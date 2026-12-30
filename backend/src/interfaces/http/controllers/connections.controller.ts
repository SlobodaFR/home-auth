import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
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
  ListMyConnectionsUseCase,
  LINK_COOKIE_MAX_AGE_MS,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
  UnlinkMyGoogleUseCase,
} from '../../../application/connection/google-connection.use-cases';
import {
  LinkCookidooUseCase,
  UnlinkCookidooUseCase,
} from '../../../application/connection/cookidoo-connection.use-cases';
import { CookidooRecipesUseCase } from '../../../application/connection/cookidoo-recipes.use-case';
import { GoogleTokenUseCase } from '../../../application/connection/google-token.use-case';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  CookidooGetDto,
  CookidooRecipeResponseDto,
  CookidooSavedResponseDto,
  CookidooSearchDto,
  CookidooSearchResponseDto,
  CookidooServiceRequestDto,
  LinkCookidooDto,
} from '../dto/cookidoo.dto';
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
    private readonly listMyConnections: ListMyConnectionsUseCase,
    private readonly unlinkMyGoogle: UnlinkMyGoogleUseCase,
    private readonly unlinkGoogle: UnlinkGoogleUseCase,
    private readonly googleToken: GoogleTokenUseCase,
    private readonly linkCookidoo: LinkCookidooUseCase,
    private readonly unlinkCookidoo: UnlinkCookidooUseCase,
    private readonly cookidooRecipes: CookidooRecipesUseCase,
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

  @Get('mine')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Status of my own connections (any member)' })
  listMine(@CurrentUser() user: SessionUser) {
    return this.listMyConnections.execute(user.id);
  }

  @Post('google/mine/start')
  @HttpCode(200)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Start linking my own Google account (any member)',
    description:
      "Same as /connections/google/start, for the member's personal account. Sets the sealed linking cookie and returns the URL.",
  })
  async startMine(
    @CurrentUser() user: SessionUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ url: string }> {
    const { url, cookie } = await this.startLink.execute(user.id, 'mine');
    res.cookie(linkCookieName(), cookie, {
      ...linkCookieOptions(),
      maxAge: LINK_COOKIE_MAX_AGE_MS,
    });
    return { url };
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
    const account = this.completeLink.targetOf(cookies[linkCookieName()]);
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
    if (account === 'mine') {
      target.searchParams.set('account', 'mine');
    }
    res.redirect(302, target.toString());
  }

  @Delete('google/mine')
  @HttpCode(204)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Unlink my own Google account (any member, idempotent)',
  })
  async unlinkMine(@CurrentUser() user: SessionUser): Promise<void> {
    await this.unlinkMyGoogle.execute(user.id);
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
      'Authenticated by client_id and client_secret. The client needs the google-calendar.events permission and must be attached to the family. With user_id, the answer is the own account of that member (the member must belong to the family).',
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
      userId: dto.user_id,
    });
  }

  @Put('cookidoo')
  @HttpCode(204)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Link the French Cookidoo account (owner or adult)',
    description:
      'Nothing is stored until Cookidoo has accepted the login. The password is kept encrypted to reconnect by itself.',
  })
  @ApiResponse({ status: 422, description: 'INVALID_CREDENTIALS' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({ status: 502, description: 'PROVIDER_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'CONNECTIONS_DISABLED' })
  async linkCookidooAccount(
    @CurrentUser() user: SessionUser,
    @Body() dto: LinkCookidooDto,
  ): Promise<void> {
    await this.linkCookidoo.execute(user.id, {
      email: dto.email,
      password: dto.password,
    });
  }

  @Delete('cookidoo')
  @HttpCode(204)
  @UseGuards(SameOriginGuard, SessionAuthGuard)
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Unlink Cookidoo (owner or adult, idempotent)',
    description:
      'Deletes the session and the password. The session at Cookidoo is not closed: changing the Cookidoo password does.',
  })
  async unlinkCookidooAccount(@CurrentUser() user: SessionUser): Promise<void> {
    await this.unlinkCookidoo.execute(user.id);
  }

  @Post('cookidoo/recipes/search')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: minutes(1) } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      "Search Cookidoo recipes through a family's account (service to service)",
    description:
      'Authenticated by client_id and client_secret. The client needs the cookidoo.read permission and must be attached to the family. Read-only.',
  })
  @ApiResponse({ status: 200, type: CookidooSearchResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid client credentials' })
  @ApiResponse({ status: 403, description: 'CONNECTION_FORBIDDEN' })
  @ApiResponse({ status: 404, description: 'NOT_CONNECTED' })
  @ApiResponse({ status: 409, description: 'CONNECTION_EXPIRED' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({ status: 502, description: 'PROVIDER_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'CONNECTIONS_DISABLED' })
  searchRecipes(@Body() dto: CookidooSearchDto) {
    return this.cookidooRecipes.search(callerOf(dto), dto.query);
  }

  @Post('cookidoo/recipes/saved')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: minutes(1) } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      "The recipes of the family's shopping list and personal recipes (service to service)",
  })
  @ApiResponse({ status: 200, type: CookidooSavedResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid client credentials' })
  @ApiResponse({ status: 403, description: 'CONNECTION_FORBIDDEN' })
  @ApiResponse({ status: 404, description: 'NOT_CONNECTED' })
  @ApiResponse({ status: 409, description: 'CONNECTION_EXPIRED' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({ status: 502, description: 'PROVIDER_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'CONNECTIONS_DISABLED' })
  savedRecipes(@Body() dto: CookidooServiceRequestDto) {
    return this.cookidooRecipes.saved(callerOf(dto));
  }

  @Post('cookidoo/recipes/get')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: minutes(1) } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'One recipe with its ingredients (service to service)',
    description:
      'A personal recipe has one-line ingredients: name carries the whole text and quantity is null.',
  })
  @ApiResponse({ status: 200, type: CookidooRecipeResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid client credentials' })
  @ApiResponse({ status: 403, description: 'CONNECTION_FORBIDDEN' })
  @ApiResponse({ status: 404, description: 'NOT_CONNECTED' })
  @ApiResponse({ status: 409, description: 'CONNECTION_EXPIRED' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({ status: 502, description: 'PROVIDER_UNAVAILABLE' })
  @ApiResponse({ status: 503, description: 'CONNECTIONS_DISABLED' })
  getRecipe(@Body() dto: CookidooGetDto) {
    return this.cookidooRecipes.get(callerOf(dto), dto.kind, dto.id);
  }
}

const callerOf = (dto: CookidooServiceRequestDto) => ({
  clientId: dto.client_id,
  clientSecret: dto.client_secret,
  familyId: dto.family_id,
});
