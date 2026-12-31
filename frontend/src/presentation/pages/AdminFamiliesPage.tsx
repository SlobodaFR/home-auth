import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AdminClientSummary,
  AdminFamily,
  AdminUser,
  AdminAddableRole,
  AssignableRole,
  apiClient,
} from '../../infrastructure/api-client';
import { Link } from 'react-router-dom';
import {
  familyErrorMessage,
  freeAccounts,
  SCREEN_ROLE_EXPLANATION,
  roleLabel,
  sortMembers,
} from '../../domain/family';
import { Modal } from '../components/Modal';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary outline-none';
const INPUT = `w-full min-h-[44px] px-md py-sm bg-canvas border border-hairline rounded-lg text-ink font-body-md focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all outline-none`;
const PRIMARY_BUTTON = `min-h-[44px] px-lg py-sm bg-primary text-white rounded-lg font-button-md text-button-md hover:bg-primary-container transition-all disabled:opacity-50 ${FOCUS}`;
const SECONDARY_BUTTON = `min-h-[44px] px-lg py-sm border border-hairline rounded-lg font-button-md text-button-md text-charcoal hover:bg-soft-cloud transition-all ${FOCUS}`;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Erreur inconnue';
}

export function AdminFamiliesPage() {
  const [families, setFamilies] = useState<AdminFamily[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [clients, setClients] = useState<AdminClientSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [ownerUserId, setOwnerUserId] = useState('');
  const [creating, setCreating] = useState(false);
  const [dissolveTarget, setDissolveTarget] = useState<AdminFamily | null>(
    null,
  );
  const [dissolving, setDissolving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{
    family: AdminFamily;
    userId: string;
  } | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [loadedFamilies, loadedUsers, loadedClients] = await Promise.all([
        apiClient.fetchAdminFamilies(),
        apiClient.fetchUsers(),
        apiClient.fetchClients(),
      ]);
      setFamilies(loadedFamilies);
      setUsers(loadedUsers);
      setClients(loadedClients);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const free = freeAccounts(users, families);
  const userName = (id: string) =>
    users.find((user) => user.id === id)?.name ?? id;
  const clientName = (id: string) =>
    clients.find((client) => client.id === id)?.name ?? id;

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await apiClient.createFamily({ name: name.trim(), ownerUserId });
      setName('');
      setOwnerUserId('');
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  }

  async function attach(family: AdminFamily, clientId: string) {
    setError(null);
    try {
      await apiClient.attachClientToFamily(family.id, clientId);
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function detach(family: AdminFamily, clientId: string) {
    setError(null);
    try {
      await apiClient.detachClientFromFamily(family.id, clientId);
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function setMember(
    family: AdminFamily,
    userId: string,
    role: AdminAddableRole,
  ): Promise<boolean> {
    setError(null);
    try {
      await apiClient.setFamilyMember(family.id, userId, role);
      await load();
      return true;
    } catch (err) {
      setError(familyErrorMessage(err));
      await load();
      return false;
    }
  }

  async function removeMember(family: AdminFamily, userId: string) {
    setError(null);
    setRemoving(true);
    try {
      await apiClient.removeAdminFamilyMember(family.id, userId);
    } catch (err) {
      setError(familyErrorMessage(err));
    } finally {
      setRemoveTarget(null);
      setRemoving(false);
      await load();
    }
  }

  async function dissolve(family: AdminFamily) {
    setError(null);
    setDissolving(true);
    try {
      await apiClient.dissolveFamily(family.id);
      setDissolveTarget(null);
      await load();
    } catch (err) {
      setDissolveTarget(null);
      setError(messageOf(err));
    } finally {
      setDissolving(false);
    }
  }

  return (
    <main className="max-w-7xl mx-auto px-margin-mobile md:px-margin-desktop py-xxl flex flex-col gap-xl">
      <div>
        <h1 className="font-heading-xl text-heading-xl text-ink tracking-tight">
          Familles
        </h1>
        <p className="font-body-md text-body-md text-mute mt-xs">
          Une famille donne accès aux applications qui lui sont rattachées à
          tous ses membres.
        </p>
      </div>

      <form
        onSubmit={(event) => void handleCreate(event)}
        className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col md:flex-row md:items-end gap-md"
      >
        <label className="flex-1 space-y-xs">
          <span className="font-label-sm text-label-sm text-charcoal block px-xs">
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
        <label className="flex-1 space-y-xs">
          <span className="font-label-sm text-label-sm text-charcoal block px-xs">
            Responsable
          </span>
          <select
            value={ownerUserId}
            required
            onChange={(event) => setOwnerUserId(event.target.value)}
            className={INPUT}
          >
            <option value="">Choisir un utilisateur</option>
            {free.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name} ({user.email})
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={creating} className={PRIMARY_BUTTON}>
          {creating ? 'Création...' : 'Créer la famille'}
        </button>
      </form>

      {error && (
        <p role="alert" className="font-caption text-caption text-error">
          {error}
        </p>
      )}

      {loading ? (
        <p className="font-body-md text-body-md text-mute">Chargement...</p>
      ) : families.length === 0 ? (
        <div className="bg-canvas border border-hairline rounded-xl p-xl text-center">
          <p className="font-body-strong text-body-strong text-ink">
            Aucune famille
          </p>
          <p className="font-caption text-caption text-mute mt-xs">
            Crée une famille pour commencer.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-lg">
          {families.map((family) => (
            <FamilyCard
              key={family.id}
              family={family}
              ownerName={userName(family.ownerUserId)}
              clients={clients}
              clientName={clientName}
              userName={userName}
              freeUsers={free}
              onSetMember={(userId, role) => setMember(family, userId, role)}
              onRemoveMember={(userId) => {
                setError(null);
                setRemoveTarget({ family, userId });
              }}
              onAttach={(clientId) => void attach(family, clientId)}
              onDetach={(clientId) => void detach(family, clientId)}
              onDissolve={() => {
                setError(null);
                setDissolveTarget(family);
              }}
            />
          ))}
        </ul>
      )}

      {removeTarget && (
        <Modal
          title={`Retirer ${userName(removeTarget.userId)} ?`}
          onClose={() => setRemoveTarget(null)}
        >
          <p className="font-body-md text-body-md text-mute">
            {userName(removeTarget.userId)} ne fera plus partie de la famille{' '}
            {removeTarget.family.name}. Sans autre accès, ses sessions sur les
            applications rattachées sont coupées.
          </p>
          <div className="flex gap-md">
            <button
              type="button"
              disabled={removing}
              onClick={() =>
                void removeMember(removeTarget.family, removeTarget.userId)
              }
              className={`flex-1 min-h-[44px] px-lg py-sm bg-error text-white rounded-lg font-button-md text-button-md hover:opacity-90 transition-all disabled:opacity-50 ${FOCUS}`}
            >
              {removing ? 'Retrait...' : 'Retirer'}
            </button>
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              className={`flex-1 ${SECONDARY_BUTTON}`}
            >
              Annuler
            </button>
          </div>
        </Modal>
      )}

      {dissolveTarget && (
        <Modal
          title={`Dissoudre ${dissolveTarget.name} ?`}
          onClose={() => setDissolveTarget(null)}
        >
          <p className="font-body-md text-body-md text-mute">
            Les {dissolveTarget.members.length} membres quittent la famille.
            Ceux qui n'ont pas d'autre accès perdent l'accès aux applications
            rattachées et sont déconnectés de celles-ci. Cette action est
            définitive.
          </p>
          <div className="flex gap-md">
            <button
              type="button"
              disabled={dissolving}
              onClick={() => void dissolve(dissolveTarget)}
              className={`flex-1 min-h-[44px] px-lg py-sm bg-error text-white rounded-lg font-button-md text-button-md hover:opacity-90 transition-all disabled:opacity-50 ${FOCUS}`}
            >
              {dissolving ? 'Dissolution...' : 'Dissoudre'}
            </button>
            <button
              type="button"
              onClick={() => setDissolveTarget(null)}
              className={`flex-1 ${SECONDARY_BUTTON}`}
            >
              Annuler
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

function FamilyCard({
  family,
  ownerName,
  clients,
  clientName,
  userName,
  freeUsers,
  onSetMember,
  onRemoveMember,
  onAttach,
  onDetach,
  onDissolve,
}: {
  family: AdminFamily;
  ownerName: string;
  clients: AdminClientSummary[];
  clientName: (id: string) => string;
  userName: (id: string) => string;
  freeUsers: AdminUser[];
  onSetMember: (userId: string, role: AdminAddableRole) => Promise<boolean>;
  onRemoveMember: (userId: string) => void;
  onAttach: (clientId: string) => void;
  onDetach: (clientId: string) => void;
  onDissolve: () => void;
}) {
  const [selected, setSelected] = useState('');
  const [newUserId, setNewUserId] = useState('');
  const [newRole, setNewRole] = useState<AdminAddableRole>('adult');
  const available = clients.filter(
    (client) => !family.clientIds.includes(client.id),
  );
  const selectId = `attach-${family.id}`;
  const count = family.members.length;

  return (
    <li className="bg-canvas border border-hairline rounded-xl p-lg flex flex-col gap-md">
      <div className="flex items-start justify-between gap-md">
        <div className="min-w-0">
          <h2 className="font-heading-md text-heading-md text-ink truncate">
            {family.name}
          </h2>
          <p className="font-caption text-caption text-mute">
            Responsable : {ownerName} · {count} membre{count > 1 ? 's' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onDissolve}
          className={`shrink-0 min-h-[44px] px-md font-label-sm text-label-sm text-error hover:underline uppercase ${FOCUS}`}
        >
          Dissoudre
        </button>
      </div>

      <div>
        <p className="font-label-sm text-label-sm text-charcoal uppercase tracking-wider mb-sm">
          Membres
        </p>
        <ul className="divide-y divide-hairline">
          {sortMembers(family.members, userName).map((member) => {
            const roleId = `role-${family.id}-${member.userId}`;
            return (
              <li
                key={member.userId}
                className="py-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
              >
                <span className="min-w-0 truncate font-body-md text-body-md text-ink">
                  {userName(member.userId)}
                </span>
                {member.role === 'owner' ? (
                  <span className="shrink-0 self-start sm:self-auto inline-flex items-center px-sm py-xs rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                    {roleLabel('owner')}
                  </span>
                ) : member.role === 'screen' ? (
                  // A screen keeps its role: no selector, only removal.
                  <div className="flex items-center gap-sm">
                    <span className="shrink-0 inline-flex items-center px-sm py-xs rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                      {roleLabel('screen')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveMember(member.userId)}
                      aria-label={`Retirer ${userName(member.userId)} de ${family.name}`}
                      className={`shrink-0 min-h-[44px] px-md font-label-sm text-label-sm text-error hover:underline uppercase ${FOCUS}`}
                    >
                      Retirer
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-sm">
                    <label htmlFor={roleId} className="sr-only">
                      Rôle de {userName(member.userId)}
                    </label>
                    <select
                      id={roleId}
                      value={member.role}
                      onChange={(event) =>
                        void onSetMember(
                          member.userId,
                          event.target.value as AssignableRole,
                        )
                      }
                      className={`min-h-[44px] px-md bg-canvas border border-hairline rounded-lg text-ink font-body-md ${FOCUS}`}
                    >
                      <option value="adult">{roleLabel('adult')}</option>
                      <option value="child">{roleLabel('child')}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => onRemoveMember(member.userId)}
                      aria-label={`Retirer ${userName(member.userId)} de ${family.name}`}
                      className={`shrink-0 min-h-[44px] px-md font-label-sm text-label-sm text-error hover:underline uppercase ${FOCUS}`}
                    >
                      Retirer
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <p className="font-caption text-caption text-mute">
          {SCREEN_ROLE_EXPLANATION}
        </p>
        {freeUsers.length > 0 ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (newUserId) {
                void onSetMember(newUserId, newRole).then((done) => {
                  if (done) {
                    setNewUserId('');
                  }
                });
              }
            }}
            className="flex flex-col sm:flex-row gap-sm mt-sm"
          >
            <label htmlFor={`add-user-${family.id}`} className="sr-only">
              Compte à ajouter à {family.name}
            </label>
            <select
              id={`add-user-${family.id}`}
              value={newUserId}
              onChange={(event) => setNewUserId(event.target.value)}
              className={`flex-1 min-w-0 ${INPUT}`}
            >
              <option value="">Choisir un compte</option>
              {freeUsers.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} ({user.email})
                </option>
              ))}
            </select>
            <label htmlFor={`add-role-${family.id}`} className="sr-only">
              Rôle du compte ajouté
            </label>
            <select
              id={`add-role-${family.id}`}
              value={newRole}
              onChange={(event) =>
                setNewRole(event.target.value as AdminAddableRole)
              }
              className={`sm:w-auto ${INPUT}`}
            >
              <option value="adult">{roleLabel('adult')}</option>
              <option value="child">{roleLabel('child')}</option>
              <option value="screen">{roleLabel('screen')}</option>
            </select>
            <button
              type="submit"
              disabled={!newUserId}
              className={SECONDARY_BUTTON}
            >
              Ajouter
            </button>
          </form>
        ) : (
          <p className="font-caption text-caption text-mute mt-sm">
            Aucun compte sans famille à ajouter. Crée-en un dans{' '}
            <Link
              to="/gestion/utilisateurs"
              className={`inline-flex items-center min-h-[44px] text-primary hover:underline ${FOCUS}`}
            >
              Utilisateurs
            </Link>
            .
          </p>
        )}
      </div>

      <div>
        <p className="font-label-sm text-label-sm text-charcoal uppercase tracking-wider mb-sm">
          Applications rattachées
        </p>
        <ul className="flex flex-col gap-xs">
          {family.clientIds.map((clientId) => (
            <li
              key={clientId}
              className="flex items-center justify-between gap-sm font-body-md text-body-md text-ink"
            >
              <span className="min-w-0 truncate">{clientName(clientId)}</span>
              <button
                type="button"
                onClick={() => onDetach(clientId)}
                aria-label={`Détacher ${clientName(clientId)} de ${family.name}`}
                className={`shrink-0 min-h-[44px] px-md font-label-sm text-label-sm text-error hover:underline uppercase ${FOCUS}`}
              >
                Détacher
              </button>
            </li>
          ))}
          {family.clientIds.length === 0 && (
            <li className="font-caption text-caption text-mute">
              Aucune application rattachée.
            </li>
          )}
        </ul>
      </div>

      {available.length > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (selected) {
              onAttach(selected);
              setSelected('');
            }
          }}
          className="flex flex-col sm:flex-row gap-sm"
        >
          <label htmlFor={selectId} className="sr-only">
            Application à rattacher à {family.name}
          </label>
          <select
            id={selectId}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className={`flex-1 min-w-0 ${INPUT}`}
          >
            <option value="">Choisir une application</option>
            {available.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!selected}
            className={SECONDARY_BUTTON}
          >
            Rattacher
          </button>
        </form>
      )}
    </li>
  );
}
