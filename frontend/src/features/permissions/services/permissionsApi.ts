import { apiClient, type RequestOptions } from '@/core/api/apiClient';
import type {
  UserRole,
  PermissionKey,
  RolePermissionsConfig,
  UserPermissionOverride,
  EffectiveUserPermissions,
  ApprovalRequest,
} from '@/core/permissions/types';

/**
 * Centrally Managed Permissions & Governance API Service Layer (Increment 11 Phase 4)
 */
export const permissionsApi = {
  /**
   * Fetches baseline permissions for all roles
   */
  async getRolePermissions(options?: RequestOptions): Promise<RolePermissionsConfig[]> {
    const res = await apiClient<RolePermissionsConfig[] | { roles: RolePermissionsConfig[] }>(
      '/api/admin/permissions/roles',
      {
        method: 'GET',
        ...options,
      }
    );
    return Array.isArray(res) ? res : (res?.roles ?? []);
  },

  /**
   * Updates baseline permissions for a role
   */
  async updateRolePermissions(
    role: UserRole,
    permissions: PermissionKey[],
    options?: RequestOptions
  ): Promise<RolePermissionsConfig> {
    const res = await apiClient<RolePermissionsConfig | { role: RolePermissionsConfig }>(
      `/api/admin/permissions/roles/${encodeURIComponent(role)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ permissions }),
        ...options,
      }
    );
    if ('role' in res && typeof res.role === 'object' && res.role !== null) {
      return res.role;
    }
    return res as RolePermissionsConfig;
  },

  /**
   * Fetches permission override for a specific user
   */
  async getUserPermissionOverride(
    userId: string,
    options?: RequestOptions
  ): Promise<{ override: UserPermissionOverride | null }> {
    return apiClient<{ override: UserPermissionOverride | null }>(
      `/api/admin/permissions/users/${encodeURIComponent(userId)}`,
      {
        method: 'GET',
        ...options,
      }
    );
  },

  /**
   * Saves or updates permission override for a user
   */
  async setUserPermissionOverride(
    userId: string,
    override: Omit<UserPermissionOverride, 'updatedAt'>,
    options?: RequestOptions
  ): Promise<UserPermissionOverride> {
    return apiClient<UserPermissionOverride>(
      `/api/admin/permissions/users/${encodeURIComponent(userId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(override),
        ...options,
      }
    );
  },

  /**
   * Deletes permission override for a user (resets to role baseline)
   */
  async deleteUserPermissionOverride(
    userId: string,
    options?: RequestOptions
  ): Promise<{ success: boolean; message: string }> {
    return apiClient<{ success: boolean; message: string }>(
      `/api/admin/permissions/users/${encodeURIComponent(userId)}`,
      {
        method: 'DELETE',
        ...options,
      }
    );
  },

  /**
   * Computes effective permissions for a user
   */
  async getEffectiveUserPermissions(
    userId: string,
    options?: RequestOptions
  ): Promise<EffectiveUserPermissions> {
    const raw = await apiClient<
      EffectiveUserPermissions & {
        effective?: Record<string, { granted?: boolean; source?: string }>;
      }
    >(
      `/api/admin/permissions/effective/${encodeURIComponent(userId)}`,
      {
        method: 'GET',
        ...options,
      }
    );
    if (Array.isArray(raw.permissions)) {
      return raw;
    }
    const matrix = raw.effective || {};
    const permissions = Object.entries(matrix)
      .filter(([, entry]) => Boolean(entry?.granted))
      .map(([cap]) => cap) as EffectiveUserPermissions['permissions'];
    const hasDelegatedAuthority = Object.values(matrix).some(
      (entry) => entry?.source === 'delegation' && Boolean(entry?.granted)
    );
    return {
      permissions,
      role: raw.role,
      hasDelegatedAuthority,
      override: raw.override ?? null,
    };
  },

  /**
   * Gets delegated operational authority status for a user
   */
  async getDelegatedAuthority(
    userId: string,
    options?: RequestOptions
  ): Promise<{ userId: string; enabled: boolean }> {
    return apiClient<{ userId: string; enabled: boolean }>(
      `/api/admin/permissions/governance/delegation/${encodeURIComponent(userId)}`,
      {
        method: 'GET',
        ...options,
      }
    );
  },

  /**
   * Sets delegated operational authority status for a user (bulk toggle or per-capability)
   */
  async setDelegatedAuthority(
    userId: string,
    enabled: boolean,
    options?: RequestOptions & { capabilityKey?: string }
  ): Promise<{ userId: string; enabled: boolean }> {
    const { capabilityKey, ...reqOptions } = options || {};
    return apiClient<{ userId: string; enabled: boolean }>(
      `/api/admin/permissions/governance/delegation/${encodeURIComponent(userId)}`,
      {
        method: 'POST',
        body: JSON.stringify(
          capabilityKey ? { capabilityKey, enabled } : { enabled }
        ),
        ...reqOptions,
      }
    );
  },

  /**
   * Gets all governance approval requests
   */
  async getApprovalRequests(options?: RequestOptions): Promise<ApprovalRequest[]> {
    const res = await apiClient<ApprovalRequest[] | { approvals: ApprovalRequest[] }>(
      '/api/admin/permissions/governance/approvals',
      {
        method: 'GET',
        ...options,
      }
    );
    return Array.isArray(res) ? res : (res?.approvals ?? []);
  },

  /**
   * Submits a governance approval request (dual control)
   */
  async createApprovalRequest(
    req: {
      actionType: string;
      targetEntityType?: string;
      targetEntityId?: string;
      targetId?: string;
      payloadSnapshot?: Record<string, unknown>;
      payload?: Record<string, unknown>;
      reason?: string;
      justification?: string;
    },
    options?: RequestOptions
  ): Promise<ApprovalRequest> {
    const bodyPayload = {
      actionType: req.actionType,
      targetEntityType: req.targetEntityType || 'general',
      targetEntityId: req.targetEntityId ?? req.targetId ?? '',
      payloadSnapshot: req.payloadSnapshot ?? req.payload ?? {},
      reason: req.reason ?? req.justification ?? '',
    };
    return apiClient<ApprovalRequest>('/api/admin/permissions/governance/approvals', {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
      ...options,
    });
  },

  /**
   * Approves a governance approval request
   */
  async approveApprovalRequest(
    id: string,
    notes?: string,
    options?: RequestOptions
  ): Promise<ApprovalRequest> {
    const res = await apiClient<ApprovalRequest | { approval: ApprovalRequest }>(
      `/api/admin/permissions/governance/approvals/${encodeURIComponent(id)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', reason: notes }),
        ...options,
      }
    );
    return 'approval' in res ? res.approval : res;
  },

  /**
   * Rejects a governance approval request
   */
  async rejectApprovalRequest(
    id: string,
    notes?: string,
    options?: RequestOptions
  ): Promise<ApprovalRequest> {
    const res = await apiClient<ApprovalRequest | { approval: ApprovalRequest }>(
      `/api/admin/permissions/governance/approvals/${encodeURIComponent(id)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ decision: 'reject', reason: notes }),
        ...options,
      }
    );
    return 'approval' in res ? res.approval : res;
  },
};
