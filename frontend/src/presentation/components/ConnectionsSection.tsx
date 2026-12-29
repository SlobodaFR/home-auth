import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ConnectionNotice,
  connectionStatusLabel,
  familyErrorMessage,
  googleNoticeFromParam,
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

/** The Google Agenda block of /famille. Adults and the owner link; a child only reads the status. */
export function ConnectionsSection({ role }: { role: FamilyRole }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [notice, setNotice] = useState<ConnectionNotice | null>(() =>
    googleNoticeFromParam(searchParams.get('google')),
  );
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const canManage = role === 'owner' || role === 'adult';

  // The notice is already in state: the param can go, the other ones (redirect) stay.
  useEffect(() => {
    if (searchParams.has('google')) {
      const next = new URLSearchParams(searchParams);
      next.delete('google');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    try {
      const connections = await apiClient.fetchConnections();
      setStatus(
        connections.find((connection) => connection.provider === 'google')
          ?.status ?? 'disabled',
      );
    } catch (err) {
      setError(familyErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function link() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      window.location.href = await apiClient.startGoogleLink();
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
      await apiClient.unlinkGoogle();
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
      aria-labelledby="google-title"
      className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-md"
    >
      <h2
        id="google-title"
        className="font-body-strong text-body-strong text-ink"
      >
        Google Agenda
      </h2>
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

      {notice && (
        <p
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
                {linked ? 'Relier de nouveau' : 'Relier Google Agenda'}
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
        <Modal
          title="Délier Google Agenda ?"
          onClose={() => setUnlinking(false)}
        >
          <p className="font-body-md text-body-md text-mute">
            Les applications de la famille ne pourront plus voir ni modifier vos
            agendas Google. Tu pourras les relier de nouveau quand tu veux.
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
