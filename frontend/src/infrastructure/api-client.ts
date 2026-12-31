export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  isAdmin: boolean;
  countryCode: string | null;
  locale: string | null;
}

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  avatarKey: string | null;
  isAdmin: boolean;
  createdAt: string;
}

export interface AdminClient {
  id: string;
  name: string;
  redirectUris: string[];
  /** Query string masked (`?***`); sending it back unchanged keeps the stored URL. */
  logoutWebhookUrl: string | null;
  hasWebhookSecret: boolean;
  createdAt: string;
}

export interface AdminClientSummary extends AdminClient {
  allowedUserCount: number;
}

export interface CreateClientPayload {
  id: string;
  name: string;
  redirectUris: string[];
  logoutWebhookUrl: string | null;
}

export interface UpdateClientPayload {
  name?: string;
  redirectUris?: string[];
  logoutWebhookUrl?: string | null;
}

export type FamilyRole = 'owner' | 'adult' | 'child' | 'screen';
/** What the owner may give. */
export type AssignableRole = 'adult' | 'child';
/** What the administrator may give when adding an account: `screen` is a shared device, never changed afterwards. */
export type AdminAddableRole = AssignableRole | 'screen';

export interface FamilyMemberView {
  userId: string;
  name: string;
  role: FamilyRole;
}

export interface FamilyView {
  id: string;
  name: string;
  myRole: FamilyRole;
  members: FamilyMemberView[];
  apps: { name: string; url: string }[];
}

export interface MyFamily {
  family: FamilyView | null;
}

export interface AdminFamilyMember {
  userId: string;
  role: FamilyRole;
}

export interface AdminFamily {
  id: string;
  name: string;
  ownerUserId: string;
  members: AdminFamilyMember[];
  clientIds: string[];
}

export interface ClientFamilyAccess {
  userId: string;
  familyId: string;
  role: FamilyRole;
}

export type ConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'disabled';

export interface ConnectionView {
  provider: 'google' | 'cookidoo';
  status: ConnectionStatus;
}

export type ClientCapability = 'google-calendar.events' | 'cookidoo.read';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'include', ...init });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === 'object' && 'message' in body
        ? body.message
        : null;
    const code =
      body && typeof body === 'object' && 'code' in body ? body.code : null;
    throw new ApiError(
      typeof message === 'string'
        ? message
        : `Request to ${path} failed (${response.status})`,
      response.status,
      typeof code === 'string' ? code : undefined,
    );
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

function sendJson<T>(path: string, method: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const apiClient = {
  async requestMagicLink(email: string, redirect?: string): Promise<void> {
    await sendJson('/auth/request-link', 'POST', { email, redirect });
  },

  async verifyMagicLink(token: string): Promise<{ userId: string }> {
    return sendJson('/auth/callback', 'POST', { token });
  },

  async logout(): Promise<void> {
    await request('/auth/logout', { method: 'POST' });
  },

  /** The server revalidates everything and builds the URL: the caller never does. */
  async confirmRpLogout(params: {
    client_id: string;
    post_logout_redirect_uri: string;
    state?: string;
  }): Promise<string> {
    const { redirect_to } = await sendJson<{ redirect_to: string }>(
      '/auth/rp-logout',
      'POST',
      params,
    );
    return redirect_to;
  },

  async fetchCurrentUser(): Promise<CurrentUser | null> {
    const response = await fetch('/profile', { credentials: 'include' });
    if (!response.ok) {
      return null;
    }
    return response.json() as Promise<CurrentUser>;
  },

  async updateProfile(payload: {
    name?: string;
    countryCode?: string | null;
    locale?: string | null;
  }): Promise<void> {
    await sendJson('/profile', 'PATCH', payload);
  },

  async uploadAvatar(file: File): Promise<void> {
    const formData = new FormData();
    formData.append('avatar', file);
    await request('/profile/avatar', { method: 'POST', body: formData });
  },

  fetchUsers(): Promise<AdminUser[]> {
    return request<AdminUser[]>('/admin/users');
  },

  inviteUser(email: string, name: string): Promise<AdminUser> {
    return sendJson('/admin/users', 'POST', { email, name });
  },

  updateUser(
    id: string,
    payload: { name?: string; isAdmin?: boolean },
  ): Promise<AdminUser> {
    return sendJson(`/admin/users/${id}`, 'PATCH', payload);
  },

  async revokeUserSessions(id: string): Promise<void> {
    await request(`/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {
      method: 'POST',
    });
  },

  fetchClients(): Promise<AdminClientSummary[]> {
    return request<AdminClientSummary[]>('/admin/clients');
  },

  createClient(
    payload: CreateClientPayload,
  ): Promise<{ client: AdminClient; clientSecret: string }> {
    return sendJson('/admin/clients', 'POST', payload);
  },

  updateClient(id: string, payload: UpdateClientPayload): Promise<AdminClient> {
    return sendJson(`/admin/clients/${id}`, 'PATCH', payload);
  },

  /** The secret is in this response only: show it once, never store it. */
  regenerateWebhookSecret(id: string): Promise<{ webhookSecret: string }> {
    return request(`/admin/clients/${id}/webhook-secret`, { method: 'POST' });
  },

  async deleteClient(id: string): Promise<void> {
    await request(`/admin/clients/${id}`, { method: 'DELETE' });
  },

  fetchClientAccess(clientId: string): Promise<string[]> {
    return request<string[]>(`/admin/clients/${clientId}/access`);
  },

  async grantClientAccess(clientId: string, userId: string): Promise<void> {
    await sendJson(`/admin/clients/${clientId}/access`, 'POST', { userId });
  },

  async revokeClientAccess(clientId: string, userId: string): Promise<void> {
    await request(`/admin/clients/${clientId}/access/${userId}`, {
      method: 'DELETE',
    });
  },

  fetchMyFamily(): Promise<MyFamily> {
    return request<MyFamily>('/families/mine');
  },

  renameFamily(name: string): Promise<FamilyView> {
    return sendJson('/families/mine', 'PATCH', { name });
  },

  changeFamilyMemberRole(
    userId: string,
    role: AssignableRole,
  ): Promise<FamilyView> {
    return sendJson(
      `/families/mine/members/${encodeURIComponent(userId)}`,
      'PATCH',
      { role },
    );
  },

  async removeFamilyMember(userId: string): Promise<void> {
    await request(`/families/mine/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
  },

  async leaveFamily(): Promise<void> {
    await request('/families/mine/leave', { method: 'POST' });
  },

  fetchAdminFamilies(): Promise<AdminFamily[]> {
    return request<AdminFamily[]>('/admin/families');
  },

  createFamily(payload: {
    name: string;
    ownerUserId: string;
  }): Promise<AdminFamily> {
    return sendJson('/admin/families', 'POST', payload);
  },

  /** Adds the account to the family, or changes its role when it is already a member. */
  async setFamilyMember(
    familyId: string,
    userId: string,
    role: AdminAddableRole,
  ): Promise<void> {
    await sendJson(
      `/admin/families/${encodeURIComponent(familyId)}/members/${encodeURIComponent(userId)}`,
      'PUT',
      { role },
    );
  },

  async removeAdminFamilyMember(
    familyId: string,
    userId: string,
  ): Promise<void> {
    await request(
      `/admin/families/${encodeURIComponent(familyId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  },

  async dissolveFamily(id: string): Promise<void> {
    await request(`/admin/families/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async attachClientToFamily(id: string, clientId: string): Promise<void> {
    await request(
      `/admin/families/${encodeURIComponent(id)}/clients/${encodeURIComponent(clientId)}`,
      { method: 'PUT' },
    );
  },

  async detachClientFromFamily(id: string, clientId: string): Promise<void> {
    await request(
      `/admin/families/${encodeURIComponent(id)}/clients/${encodeURIComponent(clientId)}`,
      { method: 'DELETE' },
    );
  },

  fetchClientFamilyAccess(clientId: string): Promise<ClientFamilyAccess[]> {
    return request<ClientFamilyAccess[]>(
      `/admin/clients/${encodeURIComponent(clientId)}/family-access`,
    );
  },

  fetchConnections(): Promise<ConnectionView[]> {
    return request<ConnectionView[]>('/connections');
  },

  /** The Google consent URL; the caller navigates to it (top-level). */
  async startGoogleLink(): Promise<string> {
    const result = await request<{ url: string }>('/connections/google/start', {
      method: 'POST',
    });
    return result.url;
  },

  async unlinkGoogle(): Promise<void> {
    await request('/connections/google', { method: 'DELETE' });
  },

  /** My own connections only (a member's personal account, children included). */
  fetchMyConnections(): Promise<ConnectionView[]> {
    return request<ConnectionView[]>('/connections/mine');
  },

  async startMyGoogleLink(): Promise<string> {
    const result = await request<{ url: string }>(
      '/connections/google/mine/start',
      { method: 'POST' },
    );
    return result.url;
  },

  async unlinkMyGoogle(): Promise<void> {
    await request('/connections/google/mine', { method: 'DELETE' });
  },

  /** The password goes in the body only: the caller clears its own copy right after. */
  async linkCookidoo(email: string, password: string): Promise<void> {
    await sendJson('/connections/cookidoo', 'PUT', { email, password });
  },

  async unlinkCookidoo(): Promise<void> {
    await request('/connections/cookidoo', { method: 'DELETE' });
  },

  fetchClientConnections(clientId: string): Promise<string[]> {
    return request<string[]>(
      `/admin/clients/${encodeURIComponent(clientId)}/connections`,
    );
  },

  async allowClientConnection(
    clientId: string,
    capability: ClientCapability,
  ): Promise<void> {
    await request(
      `/admin/clients/${encodeURIComponent(clientId)}/connections/${encodeURIComponent(capability)}`,
      { method: 'PUT' },
    );
  },

  async revokeClientConnection(
    clientId: string,
    capability: ClientCapability,
  ): Promise<void> {
    await request(
      `/admin/clients/${encodeURIComponent(clientId)}/connections/${encodeURIComponent(capability)}`,
      { method: 'DELETE' },
    );
  },
};
