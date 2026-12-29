import { escapeHtml } from './html-escape';

export interface FamilyInvitationEmail {
  inviterName: string;
  familyName: string;
  inviteeName: string;
  /** Plain sign-in page: the e-mail carries no token, the invitee asks for a link as usual. */
  loginUrl: string;
}

export function buildFamilyInvitationEmailHtml(
  email: FamilyInvitationEmail,
): string {
  const inviter = escapeHtml(email.inviterName);
  const family = escapeHtml(email.familyName);
  const invitee = escapeHtml(email.inviteeName);
  const loginUrl = escapeHtml(email.loginUrl);
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Invitation</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f5f5f5;font-family:Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f5f5;">
      <tr>
        <td align="center" style="padding:48px 20px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background-color:#ffffff;border:1px solid #e5e5e5;">
            <tr>
              <td style="padding:32px;text-align:center;">
                <h1 style="margin:0 0 24px;font-size:24px;color:#111111;">Bonjour ${invitee}</h1>
                <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#555555;">
                  ${inviter} t'invite à rejoindre la famille <strong>${family}</strong>.<br />
                  Connecte-toi avec cette adresse e-mail : tu verras l'invitation et tu pourras l'accepter ou la refuser.
                </p>
                <a href="${loginUrl}" style="display:inline-block;padding:12px 32px;background-color:#111111;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;">
                  Me connecter
                </a>
                <p style="margin:24px 0 0;font-size:12px;color:#999999;">Si tu ne connais pas cette personne, ignore ce message : il ne se passera rien.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
