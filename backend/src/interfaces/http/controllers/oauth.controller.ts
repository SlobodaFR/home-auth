import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthorizeUseCase } from '../../../application/auth/authorize.use-case';
import {
  ExchangeCodeUseCase,
  TokenPair,
} from '../../../application/auth/exchange-code.use-case';
import { ListClientMembersUseCase } from '../../../application/auth/list-client-members.use-case';
import { LookupUserByEmailUseCase } from '../../../application/auth/lookup-user-by-email.use-case';
import { RefreshTokenUseCase } from '../../../application/auth/refresh-token.use-case';
import { ResolveSessionUseCase } from '../../../application/auth/resolve-session.use-case';
import {
  GetUserInfoUseCase,
  UserInfo,
} from '../../../application/profile/get-user-info.use-case';
import { Telemetry } from '../../../domain/shared/telemetry';
import { AuthorizeQueryDto } from '../dto/authorize-query.dto';
import { ListClientMembersDto } from '../dto/list-client-members.dto';
import { LookupUserByEmailDto } from '../dto/lookup-user-by-email.dto';
import { TokenRequestDto } from '../dto/token-request.dto';
import {
  AccessTokenGuard,
  AccessTokenRequest,
} from '../guards/access-token.guard';
import { SESSION_SECURITY_SCHEME, sessionCookieName } from '../session-cookie';
import { TokenPairDto } from '../presenters/token-pair.dto';
import { ClientMembersDto } from '../presenters/client-members.dto';
import { UserInfoDto } from '../presenters/user-info.dto';
import { UserLookupDto } from '../presenters/user-lookup.dto';

@ApiTags('OAuth2')
@Controller()
export class OAuthController {
  constructor(
    private readonly authorizeUseCase: AuthorizeUseCase,
    private readonly exchangeCodeUseCase: ExchangeCodeUseCase,
    private readonly refreshTokenUseCase: RefreshTokenUseCase,
    private readonly getUserInfo: GetUserInfoUseCase,
    private readonly lookupUserByEmailUseCase: LookupUserByEmailUseCase,
    private readonly listClientMembersUseCase: ListClientMembersUseCase,
    private readonly resolveSession: ResolveSessionUseCase,
    private readonly config: ConfigService,
    private readonly telemetry: Telemetry,
  ) {}

  @Get('authorize')
  @ApiCookieAuth(SESSION_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Start the OAuth2 Authorization Code flow',
    description:
      'Redirects to redirect_uri with an authorization code. If the user has no active session, redirects to the login page first.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to redirect_uri?code=... or to the login page',
  })
  async authorize(
    @Query() query: AuthorizeQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const cookies = req.cookies as Record<string, string | undefined>;
    const userId =
      (await this.resolveSession.execute(cookies[sessionCookieName()]))?.id ??
      null;
    if (!userId) {
      this.telemetry.capture({
        name: 'authorize',
        properties: { outcome: 'login_required' },
      });
      const frontendUrl = this.config.get<string>(
        'FRONTEND_URL',
        'http://localhost:3000',
      );
      const loginUrl = new URL('/login', frontendUrl);
      loginUrl.searchParams.set('redirect', req.originalUrl);
      res.redirect(loginUrl.toString());
      return;
    }

    let code: string;
    try {
      code = await this.authorizeUseCase.execute({
        userId,
        clientId: query.client_id,
        redirectUri: query.redirect_uri,
        codeChallenge: query.code_challenge,
      });
    } catch (error) {
      const reason =
        error instanceof ForbiddenException
          ? 'forbidden'
          : error instanceof NotFoundException
            ? 'unknown_client'
            : 'invalid_request';
      this.telemetry.capture(
        {
          name: 'authorize',
          // Forbidden means the client exists; otherwise client_id is unverified caller input.
          properties:
            reason === 'forbidden'
              ? { outcome: reason, client_id: query.client_id }
              : { outcome: reason },
        },
        userId,
      );

      const frontendUrl = this.config.get<string>(
        'FRONTEND_URL',
        'http://localhost:3000',
      );
      const errorUrl = new URL('/error', frontendUrl);
      errorUrl.searchParams.set('reason', reason);
      errorUrl.searchParams.set('client', query.client_id);
      res.redirect(errorUrl.toString());
      return;
    }

    this.telemetry.capture(
      {
        name: 'authorize',
        properties: { client_id: query.client_id, outcome: 'code' },
      },
      userId,
    );
    const redirectUrl = new URL(query.redirect_uri);
    redirectUrl.searchParams.set('code', code);
    // Echoed verbatim for the client's CSRF check; never sent to telemetry (caller-supplied text).
    if (query.state !== undefined) {
      redirectUrl.searchParams.set('state', query.state);
    }
    res.redirect(redirectUrl.toString());
  }

  @Post('token')
  @ApiOperation({
    summary:
      'Exchange an authorization code or refresh token for an access token',
  })
  @ApiResponse({ status: 200, type: TokenPairDto })
  async token(@Body() dto: TokenRequestDto): Promise<TokenPair> {
    if (dto.grant_type === 'authorization_code') {
      if (!dto.code || !dto.redirect_uri) {
        throw new BadRequestException('code and redirect_uri are required');
      }
      return this.exchangeCodeUseCase.execute({
        code: dto.code,
        clientId: dto.client_id,
        clientSecret: dto.client_secret,
        redirectUri: dto.redirect_uri,
        codeVerifier: dto.code_verifier,
      });
    }

    if (!dto.refresh_token) {
      throw new BadRequestException('refresh_token is required');
    }
    return this.refreshTokenUseCase.execute({
      refreshToken: dto.refresh_token,
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
    });
  }

  @Get('userinfo')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get information about the authenticated user' })
  @ApiResponse({ status: 200, type: UserInfoDto })
  async userinfo(@Req() req: AccessTokenRequest): Promise<UserInfo> {
    if (!req.user) {
      throw new UnauthorizedException('Authentication required');
    }
    return this.getUserInfo.execute(req.user.sub);
  }

  @Post('users/lookup')
  @ApiOperation({
    summary: 'Resolve a User by email for a trusted OAuth2 client',
    description:
      'Service-to-service: authenticated by client_id/client_secret in the body, same as /token — no end-user session involved.',
  })
  @ApiResponse({ status: 200, type: UserLookupDto })
  @ApiResponse({ status: 404, description: 'No User with that email' })
  async lookupUserByEmail(
    @Body() dto: LookupUserByEmailDto,
  ): Promise<UserLookupDto> {
    const user = await this.lookupUserByEmailUseCase.execute({
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
      email: dto.email,
    });
    if (!user) {
      throw new NotFoundException(`No User with email ${dto.email}`);
    }
    return user;
  }

  @Post('clients/members')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'List the users who currently have access to the calling client',
    description:
      "Service-to-service: authenticated by client_id/client_secret in the body, same as /token. Only the caller's own members are returned. Used by services to reconcile after a lost access_revoked webhook.",
  })
  @ApiResponse({ status: 200, type: ClientMembersDto })
  @ApiResponse({ status: 401, description: 'Invalid client credentials' })
  async clientMembers(
    @Body() dto: ListClientMembersDto,
  ): Promise<ClientMembersDto> {
    // `families` is present only for a client attached to a family: others keep their exact answer.
    return this.listClientMembersUseCase.execute({
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
    });
  }
}
