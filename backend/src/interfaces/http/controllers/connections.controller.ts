import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, minutes } from '@nestjs/throttler';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { ResolveSessionUseCase } from '../../../application/auth/resolve-session.use-case';
import {
  CompleteGoogleLinkUseCase,
  ListConnectionsUseCase,
  LINK_COOKIE_MAX_AGE_MS,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
} from '../../../application/connection/google-connection.use-cases';
import { GoogleTokenUseCase } from '../../../application/connection/google-token.use-case';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  GoogleTokenRequestDto,
  GoogleTokenResponseDto,
} from '../dto/google-token.dto';
import { SameOriginGuard } from '../guards/same-origin.guard';
import { SessionAuthGuard, SessionUser } from '../guards/session-auth.guard';
import { linkCookieName, linkCookieOptions } from '../link-cookie';
import { SESSION_SECURITY_SCHEME, sessionCookieName } from '../session-cookie';

type Cookies = Record<string, string | undefined>;

@ApiTags('Connections')
@Controller('connections')
export class ConnectionsController {
  constructor(
    private readonly listConnections: ListConnectionsUseCase,
    private readonly startLink: StartGoogleLinkUseCase,
    private readonly completeLink: CompleteGoogleLinkUseCase,
    private readonly unlinkGoogle: UnlinkGoogleUseCase,
    private readonly googleToken: GoogleTokenUseCase,
    private readonly resolveSession: ResolveSessionUseCase,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Status of my family's connections (any member)" })
  list(@CurrentUser() user: SessionUser) {
    return this.listConnections.execute(user.id);
  }

  @Post('google/start')
  @HttpCode(200)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Start linking Google (owner or adult)',
    description:
      'Sets the sealed linking cookie and returns the URL the browser must go to.',
  })
  async start(
    @CurrentUser() user: SessionUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ url: string }> {
    const { url, cookie } = await this.startLink.execute(user.id);
    res.cookie(linkCookieName(), cookie, {
      ...linkCookieOptions(),
      maxAge: LINK_COOKIE_MAX_AGE_MS,
    });
    return { url };
  }

  /** Where Google sends the browser back. No guard: the session is read here, a failure redirects. */
  @Get('google/callback')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Return from Google',
    description: 'Always 302 to /famille?google=ok or ?google=failed.',
  })
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ): Promise<void> {
    const cookies = req.cookies as Cookies;
    const session = await this.resolveSession.execute(
      cookies[sessionCookieName()],
    );
    const outcome = await this.completeLink
      .execute({
        sessionUserId: session?.id ?? null,
        cookie: cookies[linkCookieName()],
        code: typeof code === 'string' ? code : undefined,
        state: typeof state === 'string' ? state : undefined,
        error: typeof error === 'string' ? error : undefined,
      })
      .catch(() => 'failed' as const);
    // Cleared on every return, success or not: a cookie is never reusable.
    res.clearCookie(linkCookieName(), linkCookieOptions());
    const target = new URL(
      '/famille',
      this.config.get<string>('FRONTEND_URL', 'http://localhost:3000'),
    );
    target.searchParams.set('google', outcome);
    res.redirect(302, target.toString());
  }

  @Delete('google')
  @HttpCode(204)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Unlink Google (owner or adult)',
    description:
      'Revokes at Google (best effort), then deletes the connection.',
  })
  async unlink(@CurrentUser() user: SessionUser): Promise<void> {
    await this.unlinkGoogle.execute(user.id);
  }

  @Post('google/token')
  @HttpCode(200)
  // Before the credentials are checked only the IP counts; the per-client limit follows.
  @Throttle({ default: { limit: 120, ttl: minutes(1) } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      "A Google access token for a family's calendars (service to service)",
    description:
      'Authenticated by client_id and client_secret. The client needs the google-calendar.events permission and must be attached to the family.',
  })
  @ApiResponse({ status: 200, type: GoogleTokenResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid client credentials' })
  @ApiResponse({ status: 403, description: 'CONNECTION_FORBIDDEN' })
  @ApiResponse({ status: 404, description: 'NOT_CONNECTED' })
  @ApiResponse({ status: 409, description: 'CONNECTION_EXPIRED' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({ status: 502, description: 'PROVIDER_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'CONNECTIONS_DISABLED' })
  token(@Body() dto: GoogleTokenRequestDto) {
    return this.googleToken.execute({
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
      familyId: dto.family_id,
    });
  }
}
