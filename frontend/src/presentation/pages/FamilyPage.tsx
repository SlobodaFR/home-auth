import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  SCREEN_ROLE_EXPLANATION,
  familyErrorMessage,
  roleLabel,
} from '../../domain/family';
import {
  AssignableRole,
  FamilyMemberView,
  FamilyView,
  MyFamily,
  apiClient,
} from '../../infrastructure/api-client';
import { useAuth } from '../auth/AuthProvider';
import { ConnectionsSection } from '../components/ConnectionsSection';
import { CookidooSection } from '../components/CookidooSection';
import { Modal } from '../components/Modal';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary outline-none';
const SECONDARY_BUTTON = `min-h-[44px] px-lg py-sm border border-hairline rounded-lg font-button-md text-button-md text-charcoal hover:bg-soft-cloud transition-all disabled:opacity-50 ${FOCUS}`;
const DANGER_BUTTON = `min-h-[44px] px-lg py-sm bg-error text-white rounded-lg font-button-md text-button-md hover:opacity-90 transition-all disabled:opacity-50 ${FOCUS}`;
const LINK_BUTTON = `min-h-[44px] px-md font-label-sm text-label-sm hover:underline uppercase ${FOCUS}`;
const INPUT =
  'w-full min-h-[44px] px-md py-sm bg-canvas border border-hairline rounded-lg text-ink font-body-md focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all outline-none';

export function FamilyPage() {
  const { user } = useAuth();
  const [data, setData] = useState<MyFamily | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await apiClient.fetchMyFamily());
    } catch (err) {
      setError(familyErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs an action; the error stays on screen, the data is reloaded either way. */
  async function run(action: () => Promise<void>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      await action();
      return true;
    } catch (err) {
      setError(familyErrorMessage(err));
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <main className="max-w-3xl mx-auto px-margin-mobile md:px-margin-desktop py-xxl">
        {error ? (
          <p role="alert" className="font-body-md text-body-md text-error">
            {error}
          </p>
        ) : (
          <p className="font-body-md text-body-md text-mute">Chargement...</p>
        )}
      </main>
    );
  }

  const { family } = data;

  return (
    <main className="max-w-3xl mx-auto px-margin-mobile md:px-margin-desktop py-xxl flex flex-col gap-xl">
      <div>
        <h1 className="font-heading-xl text-heading-xl text-ink tracking-tight">
          Ma famille
        </h1>
        <p className="font-body-md text-body-md text-mute mt-xs">
          Les personnes de ta famille et les applications que vous partagez.
        </p>
      </div>

      {error && (
        <p role="alert" className="font-body-md text-body-md text-error">
          {error}
        </p>
      )}

      {family ? (
        <FamilyDetails
          family={family}
          currentUserId={user?.id ?? ''}
          isAdmin={user?.isAdmin ?? false}
          busy={busy}
          run={run}
        />
      ) : (
        <div className="bg-canvas border border-hairline rounded-xl p-xl text-center">
          <p className="font-body-strong text-body-strong text-ink">
            Tu ne fais partie d'aucune famille pour le moment.
          </p>
          <p className="font-caption text-caption text-mute mt-xs">
            Demande à l'administrateur de t'ajouter à une famille.
          </p>
        </div>
      )}
    </main>
  );
}

function FamilyDetails({
  family,
  currentUserId,
  isAdmin,
  busy,
  run,
}: {
  family: FamilyView;
  currentUserId: string;
  isAdmin: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<boolean>;
}) {
  const isOwner = family.myRole === 'owner';
  const [name, setName] = useState(family.name);
  const [removeTarget, setRemoveTarget] = useState<FamilyMemberView | null>(
    null,
  );
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    setName(family.name);
  }, [family.name]);

  async function rename(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      await apiClient.renameFamily(name.trim());
    });
  }

  return (
    <>
      <section
        aria-labelledby="family-title"
        className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-lg"
      >
        {isOwner ? (
          <form
            onSubmit={(event) => void rename(event)}
            className="flex flex-col sm:flex-row sm:items-end gap-md"
          >
            <label className="flex-1 space-y-xs">
              <span
                id="family-title"
                className="font-label-sm text-label-sm text-charcoal block px-xs"
              >
                Nom de la famille
              </span>
              <input
                type="text"
                value={name}
                maxLength={60}
                required
                onChange={(event) => setName(event.target.value)}
                className={INPUT}
              />
            </label>
            <button
              type="submit"
              disabled={busy || name.trim() === family.name}
              className={SECONDARY_BUTTON}
            >
              Renommer
            </button>
          </form>
        ) : (
          <h2
            id="family-title"
            className="font-heading-md text-heading-md text-ink"
          >
            {family.name}
          </h2>
        )}

        <div>
          <h3 className="font-label-sm text-label-sm text-mute uppercase tracking-wider mb-sm">
            Membres
          </h3>
          <ul className="divide-y divide-hairline">
            {family.members.map((member) => (
              <MemberRow
                key={member.userId}
                member={member}
                isMe={member.userId === currentUserId}
                canManage={isOwner && member.role !== 'owner'}
                busy={busy}
                run={run}
                onRemove={() => setRemoveTarget(member)}
              />
            ))}
          </ul>
          {family.members.some((member) => member.role === 'screen') && (
            <p className="font-caption text-caption text-mute mt-sm">
              {SCREEN_ROLE_EXPLANATION}
            </p>
          )}
        </div>
      </section>

      {isOwner && <AddPeopleNote isAdmin={isAdmin} />}

      <section
        aria-labelledby="apps-title"
        className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-md"
      >
        <h2
          id="apps-title"
          className="font-body-strong text-body-strong text-ink"
        >
          Applications de la famille
        </h2>
        {family.apps.length === 0 ? (
          <p className="font-caption text-caption text-mute">
            Aucune application n'est partagée pour le moment.
          </p>
        ) : (
          <ul className="flex flex-col gap-sm">
            {family.apps.map((app) => (
              <li key={app.url}>
                <a
                  href={app.url}
                  className={`min-h-[44px] flex items-center justify-between gap-md px-md border border-hairline rounded-lg hover:bg-soft-cloud ${FOCUS}`}
                >
                  <span className="font-body-strong text-body-strong text-ink truncate">
                    {app.name}
                  </span>
                  <span
                    className="material-symbols-outlined text-mute"
                    aria-hidden="true"
                  >
                    open_in_new
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConnectionsSection role={family.myRole} />
      <CookidooSection role={family.myRole} />
      {family.myRole !== 'screen' && (
        <ConnectionsSection role={family.myRole} scope="mine" />
      )}

      {family.myRole === 'adult' && (
        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => setLeaving(true)}
            className={`${SECONDARY_BUTTON} text-error`}
          >
            Quitter la famille
          </button>
        </div>
      )}
      {family.myRole === 'child' && (
        <p className="font-caption text-caption text-mute">
          Pour quitter la famille, demande au responsable.
        </p>
      )}

      {removeTarget && (
        <Modal
          title={`Retirer ${removeTarget.name} ?`}
          onClose={() => setRemoveTarget(null)}
        >
          <p className="font-body-md text-body-md text-mute">
            {removeTarget.name} ne pourra plus ouvrir les applications de la
            famille, et sera déconnecté de celles-ci.
          </p>
          <div className="flex gap-md">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const target = removeTarget;
                setRemoveTarget(null);
                void run(() => apiClient.removeFamilyMember(target.userId));
              }}
              className={`${DANGER_BUTTON} flex-1`}
            >
              Retirer
            </button>
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Annuler
            </button>
          </div>
        </Modal>
      )}

      {leaving && (
        <Modal title="Quitter la famille ?" onClose={() => setLeaving(false)}>
          <p className="font-body-md text-body-md text-mute">
            Tu ne pourras plus ouvrir les applications de la famille{' '}
            {family.name}, sauf si l'administrateur t'y ajoute de nouveau.
          </p>
          <div className="flex gap-md">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setLeaving(false);
                void run(() => apiClient.leaveFamily());
              }}
              className={`${DANGER_BUTTON} flex-1`}
            >
              Quitter
            </button>
            <button
              type="button"
              onClick={() => setLeaving(false)}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Rester
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function MemberRow({
  member,
  isMe,
  canManage,
  busy,
  run,
  onRemove,
}: {
  member: FamilyMemberView;
  isMe: boolean;
  canManage: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<boolean>;
  onRemove: () => void;
}) {
  const selectId = `role-${member.userId}`;
  return (
    <li className="py-md flex flex-col sm:flex-row sm:items-center gap-sm justify-between">
      <div className="min-w-0 flex items-center gap-sm">
        <span className="font-body-strong text-body-strong text-ink truncate">
          {member.name}
          {isMe && <span className="text-mute font-normal"> (toi)</span>}
        </span>
        {(!canManage || member.role === 'screen') && (
          <span className="shrink-0 inline-flex items-center px-sm py-xs rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
            {roleLabel(member.role)}
          </span>
        )}
      </div>
      {canManage && member.role === 'screen' && (
        // A screen keeps its role: no selector, only removal.
        <div className="flex items-center gap-sm">
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className={`${LINK_BUTTON} text-error`}
            aria-label={`Retirer ${member.name}`}
          >
            Retirer
          </button>
        </div>
      )}
      {canManage && member.role !== 'screen' && (
        <div className="flex items-center gap-sm">
          <label htmlFor={selectId} className="sr-only">
            Rôle de {member.name}
          </label>
          <select
            id={selectId}
            value={member.role}
            disabled={busy}
            onChange={(event) =>
              void run(async () => {
                await apiClient.changeFamilyMemberRole(
                  member.userId,
                  event.target.value as AssignableRole,
                );
              })
            }
            className={`min-h-[44px] px-md bg-canvas border border-hairline rounded-lg text-ink font-body-md ${FOCUS}`}
          >
            <option value="adult">Adulte</option>
            <option value="child">Enfant</option>
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className={`${LINK_BUTTON} text-error`}
            aria-label={`Retirer ${member.name}`}
          >
            Retirer
          </button>
        </div>
      )}
    </li>
  );
}

function AddPeopleNote({ isAdmin }: { isAdmin: boolean }) {
  return (
    <p className="font-caption text-caption text-mute">
      {isAdmin ? (
        <>
          Pour ajouter ou retirer des personnes, rends-toi dans{' '}
          <Link
            to="/gestion/familles"
            className={`inline-flex items-center min-h-[44px] text-primary hover:underline ${FOCUS}`}
          >
            Familles
          </Link>
          .
        </>
      ) : (
        "Pour ajouter quelqu'un à la famille, demande à l'administrateur."
      )}
    </p>
  );
}
