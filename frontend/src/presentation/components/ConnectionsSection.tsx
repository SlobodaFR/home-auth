import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ConnectionNotice,
  ConnectionScope,
  connectionStatusLabel,
  familyErrorMessage,
  googleNoticeFromParam,
  googleNoticeScope,
} from '../../domain/family';
import {
  ConnectionStatus,
  FamilyRole,
  apiClient,
} from '../../infrastructure/api-client';
import { Modal } from './Modal';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary outline-none';
const PRIMARY_BUTTON = `min-h-[44px] px-lg py-sm bg-primary text-white rounded-lg font-button-md text-button-md hover:bg-primary-container transition-all disabled:opacity-50 ${FOCUS}`;
const SECONDARY_BUTTON = `min-h-[44px] px-lg py-sm border border-hairline rounded-lg font-button-md text-button-md text-charcoal hover:bg-soft-cloud transition-all disabled:opacity-50 ${FOCUS}`;
const DANGER_BUTTON = `min-h-[44px] px-lg py-sm bg-error text-white rounded-lg font-button-md text-button-md hover:opacity-90 transition-all disabled:opacity-50 ${FOCUS}`;

const GOOGLE_ACCOUNT_URL = 'https://myaccount.google.com/connections';

function GoogleAccessLink() {
  return (
    <a href={GOOGLE_ACCOUNT_URL} className={`text-primary underline ${FOCUS}`}>
      dans ton compte Google
    </a>
  );
}

/** What differs between the family's account and the member's own one. */
const SCOPES = {
  family: {
    titleId: 'google-title',
    title: 'Google Agenda de la famille',
    fetch: () => apiClient.fetchConnections(),
    start: () => apiClient.startGoogleLink(),
    unlink: () => apiClient.unlinkGoogle(),
    linkLabel: 'Relier Google Agenda',
    unlinkTitle: 'Délier Google Agenda ?',
  },
  mine: {
    titleId: 'google-mine-title',
    title: 'Mon Google Agenda',
    fetch: () => apiClient.fetchMyConnections(),
    start: () => apiClient.startMyGoogleLink(),
    unlink: () => apiClient.unlinkMyGoogle(),
    linkLabel: 'Relier mon Google Agenda',
    unlinkTitle: 'Délier mon Google Agenda ?',
  },
} satisfies Record<ConnectionScope, unknown>;

/**
 * A Google Agenda block of /famille. `family`: adults and the owner link, a child only reads
 * the status. `mine`: every member, children included, links and unlinks their own account.
 */
export function ConnectionsSection({
  role,
  scope = 'family',
}: {
  role: FamilyRole;
  scope?: ConnectionScope;
}) {
  const config = SCOPES[scope];
  const [searchParams, setSearchParams] = useSearchParams();
  const [notice, setNotice] = useState<ConnectionNotice | null>(() =>
    googleNoticeScope(searchParams.get('account')) === scope
      ? googleNoticeFromParam(
          searchParams.get('google'),
          searchParams.get('account'),
        )
      : null,
  );
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const canManage = scope === 'mine' || role === 'owner' || role === 'adult';

  // The notice is already in state: the params can go, the other ones (redirect) stay.
  useEffect(() => {
    if (searchParams.has('google') || searchParams.has('account')) {
      const next = new URLSearchParams(searchParams);
      next.delete('google');
      next.delete('account');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Back from Google on a phone, this block is below the fold. Once the status is there, the page
  // has its final height.
  const ready = status !== null;
  useEffect(() => {
    if (ready) noticeRef.current?.scrollIntoView({ block: 'center' });
  }, [ready]);

  const load = useCallback(async () => {
    try {
      const connections = await config.fetch();
      setStatus(
        connections.find((connection) => connection.provider === 'google')
          ?.status ?? 'disabled',
      );
    } catch (err) {
      setError(familyErrorMessage(err));
    }
  }, [config]);

  useEffect(() => {
    void load();
  }, [load]);

  async function link() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      window.location.href = await config.start();
    } catch (err) {
      setError(familyErrorMessage(err));
      setBusy(false);
    }
  }

  async function unlink() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await config.unlink();
    } catch (err) {
      setError(familyErrorMessage(err));
    } finally {
      await load();
      setBusy(false);
    }
  }

  const linked = status === 'connected' || status === 'expired';

  return (
    <section
      aria-labelledby={config.titleId}
      className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-md"
    >
      <h2
        id={config.titleId}
        className="font-body-strong text-body-strong text-ink"
      >
        {config.title}
      </h2>
      {scope === 'family' ? (
        <p className="font-caption text-caption text-mute">
          Une fois relié, les applications de la famille autorisées peuvent voir
          la liste des agendas et leurs événements, et créer, modifier ou
          supprimer des événements.{' '}
          <Link
            to="/confidentialite"
            className={`text-primary underline ${FOCUS}`}
          >
            Ce qui est fait de ces données
          </Link>
        </p>
      ) : (
        <div className="flex flex-col gap-xs font-caption text-caption text-mute">
          <p>
            C'est ton propre compte Google, pas celui de la famille. Les
            applications de la famille autorisées pourront voir la liste de tes
            agendas et leurs événements, et en gérer les événements.
          </p>
          <p>
            Rien ne s'affiche dans l'application tant que tu n'as pas choisi tes
            agendas dans l'application elle-même (par exemple l'application
            Famille).{' '}
            <Link
              to="/confidentialite"
              className={`text-primary underline ${FOCUS}`}
            >
              Ce qui est fait de ces données
            </Link>
          </p>
        </div>
      )}

      {notice && (
        <p
          ref={noticeRef}
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`font-body-md text-body-md ${notice.kind === 'error' ? 'text-error' : 'text-secondary'}`}
        >
          {notice.message}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body-md text-body-md text-error">
          {error}
        </p>
      )}

      {status === null ? (
        !error && (
          <p className="font-caption text-caption text-mute">Chargement...</p>
        )
      ) : (
        <>
          <p className="font-body-md text-body-md text-ink">
            État : <strong>{connectionStatusLabel(status)}</strong>
          </p>
          {canManage && status !== 'disabled' && (
            <div className="flex flex-col sm:flex-row gap-md">
              <button
                type="button"
                disabled={busy}
                onClick={() => void link()}
                className={PRIMARY_BUTTON}
              >
                {linked ? 'Relier de nouveau' : config.linkLabel}
              </button>
              {linked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setUnlinking(true)}
                  className={`${SECONDARY_BUTTON} text-error`}
                >
                  Délier
                </button>
              )}
            </div>
          )}
          {!canManage && (
            <p className="font-caption text-caption text-mute">
              Pour relier ou délier Google Agenda, demande à un adulte de la
              famille.
            </p>
          )}
        </>
      )}

      {unlinking && (
        <Modal title={config.unlinkTitle} onClose={() => setUnlinking(false)}>
          <p className="font-body-md text-body-md text-mute">
            {scope === 'family'
              ? 'Les applications de la famille ne pourront plus voir ni modifier les agendas Google de la famille.'
              : 'Les applications de la famille ne pourront plus voir ni modifier tes agendas Google.'}{' '}
            Tu pourras les relier de nouveau quand tu veux.
          </p>
          <p className="font-caption text-caption text-mute">
            L'accès peut rester listé chez Google. Pour l'y retirer, rends-toi{' '}
            <GoogleAccessLink />.
          </p>
          <div className="flex gap-md">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setUnlinking(false);
                void unlink();
              }}
              className={`${DANGER_BUTTON} flex-1`}
            >
              Délier
            </button>
            <button
              type="button"
              onClick={() => setUnlinking(false)}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Annuler
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
