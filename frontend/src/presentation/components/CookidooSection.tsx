import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  cookidooErrorMessage,
  cookidooStatusLabel,
  familyErrorMessage,
  providerStatus,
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
const INPUT = `w-full min-h-[44px] px-md py-sm bg-canvas border border-hairline rounded-lg text-ink font-body-md text-body-md ${FOCUS}`;

/**
 * The Cookidoo block of /famille. Owner and adults link (e-mail + password) and unlink; a child
 * only reads the status. The fields are uncontrolled and emptied as soon as they are read: the
 * password lives in no React state, no URL and no log, whatever the outcome.
 */
export function CookidooSection({ role }: { role: FamilyRole }) {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const canManage = role === 'owner' || role === 'adult';

  const load = useCallback(async () => {
    try {
      setStatus(providerStatus(await apiClient.fetchConnections(), 'cookidoo'));
    } catch (err) {
      setError(familyErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const emailField = data.get('email');
    const passwordField = data.get('password');
    const email = typeof emailField === 'string' ? emailField.trim() : '';
    const password = typeof passwordField === 'string' ? passwordField : '';
    // Emptied before anything is sent: nothing stays in the page, success or not.
    form.reset();
    if (!email || !password) {
      setSuccess(null);
      setError('Saisis ton adresse e-mail et ton mot de passe Cookidoo.');
      return;
    }
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await apiClient.linkCookidoo(email, password);
      setSuccess('Cookidoo est relié à ta famille.');
    } catch (err) {
      setError(cookidooErrorMessage(err));
    } finally {
      await load();
      setBusy(false);
    }
  }

  async function unlink() {
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await apiClient.unlinkCookidoo();
    } catch (err) {
      setError(cookidooErrorMessage(err));
    } finally {
      await load();
      setBusy(false);
    }
  }

  const linked = status === 'connected' || status === 'expired';

  return (
    <section
      aria-labelledby="cookidoo-title"
      className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-md"
    >
      <h2
        id="cookidoo-title"
        className="font-body-strong text-body-strong text-ink"
      >
        Cookidoo de la famille
      </h2>
      <div className="flex flex-col gap-xs font-caption text-caption text-mute">
        <p>
          Une fois relié, les applications de la famille autorisées peuvent
          chercher et lire tes recettes Cookidoo (jamais les modifier). Seuls
          les comptes Cookidoo français sont pris en charge.
        </p>
        <p>
          home-auth garde ton mot de passe chiffré pour se reconnecter tout
          seul. Les autres services ne reçoivent que des recettes, jamais la
          session ni le mot de passe.{' '}
          <Link
            to="/confidentialite"
            className={`text-primary underline ${FOCUS}`}
          >
            Ce qui est fait de ces données
          </Link>
        </p>
      </div>

      {success && (
        <p role="status" className="font-body-md text-body-md text-secondary">
          {success}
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
            État : <strong>{cookidooStatusLabel(status)}</strong>
          </p>
          {status === 'expired' && (
            <p role="note" className="font-body-md text-body-md text-error">
              Cookidoo a refusé le mot de passe gardé (il a peut-être changé).
              Saisis-le de nouveau pour relier Cookidoo.
            </p>
          )}
          {canManage && status !== 'disabled' && (
            <form
              ref={formRef}
              onSubmit={(event) => void link(event)}
              autoComplete="off"
              className="flex flex-col gap-md"
            >
              <label className="flex flex-col gap-xs font-body-md text-body-md text-ink">
                Adresse e-mail Cookidoo
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  className={INPUT}
                />
              </label>
              <label className="flex flex-col gap-xs font-body-md text-body-md text-ink">
                Mot de passe Cookidoo
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  className={INPUT}
                />
              </label>
              <div className="flex flex-col sm:flex-row gap-md">
                <button
                  type="submit"
                  disabled={busy}
                  className={PRIMARY_BUTTON}
                >
                  {linked ? 'Relier de nouveau' : 'Relier Cookidoo'}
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
            </form>
          )}
          {!canManage && (
            <p className="font-caption text-caption text-mute">
              Pour relier ou délier Cookidoo, demande à un adulte de la famille.
            </p>
          )}
        </>
      )}

      {unlinking && (
        <Modal title="Délier Cookidoo ?" onClose={() => setUnlinking(false)}>
          <p className="font-body-md text-body-md text-mute">
            Les applications de la famille ne pourront plus lire les recettes
            Cookidoo, et le mot de passe gardé sera supprimé. Tu pourras relier
            Cookidoo de nouveau quand tu veux.
          </p>
          <p className="font-caption text-caption text-mute">
            Délier ne ferme pas la session ouverte chez Cookidoo. Pour la
            fermer, change ton mot de passe Cookidoo.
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
