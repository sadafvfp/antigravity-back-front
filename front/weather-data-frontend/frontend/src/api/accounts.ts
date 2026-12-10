import { apiRequest, invalidateApiCacheByPrefix } from './client'

export type Profile = {
  uuid: string
  username: string
  is_superuser: boolean
}

export type ChangePasswordPayload = {
  current_password: string
  new_password: string
  re_new_password: string
}

export type UserListItem = {
  uuid: string
  username: string
  is_superuser: boolean
  is_active: boolean
  date_joined: string
  last_login: string | null
}

export type PaginatedUsers = {
  count: number
  next: string | null
  previous: string | null
  results: UserListItem[]
}

export type UserProfileUpdatePayload = {
  username: string
  is_superuser: boolean
  is_active: boolean
}

export type AdminUserCreatePayload = {
  username: string
  password: string
  re_password: string
  is_superuser: boolean
  is_active: boolean
}

export type SetPasswordPayload = {
  new_password: string
  re_new_password: string
}

export async function fetchProfile(
  options: { cache?: 'default' | 'reload' | 'no-store' } = {},
): Promise<Profile> {
  return apiRequest<Profile>('/accounts/profile/', options)
}

export async function updateProfileUsername(username: string): Promise<Profile> {
  const profile = await apiRequest<Profile>('/accounts/profile/', {
    method: 'PUT',
    body: { username },
  })
  invalidateApiCacheByPrefix('/accounts/profile')
  return profile
}

export async function changePassword(payload: ChangePasswordPayload): Promise<void> {
  await apiRequest('/accounts/password/change/', {
    method: 'POST',
    body: payload,
    json: false,
  })
}

export type ListUsersParams = {
  page?: number
  page_size?: number
  username?: string
  is_active?: boolean
  is_superuser?: boolean
  date_joined_after?: string
  date_joined_before?: string
  last_login_after?: string
  last_login_before?: string
  never_logged_in?: boolean
  search?: string
  ordering?: string
}

function appendListParam(search: URLSearchParams, key: string, value: string | boolean | undefined) {
  if (value === undefined || value === '') {
    return
  }
  search.set(key, typeof value === 'boolean' ? (value ? 'true' : 'false') : value)
}

export async function listUsers(params: ListUsersParams = {}): Promise<PaginatedUsers> {
  const search = new URLSearchParams()
  if (params.page != null) {
    search.set('page', String(params.page))
  }
  if (params.page_size != null) {
    search.set('page_size', String(params.page_size))
  }
  appendListParam(search, 'username', params.username)
  appendListParam(search, 'is_active', params.is_active)
  appendListParam(search, 'is_superuser', params.is_superuser)
  appendListParam(search, 'date_joined_after', params.date_joined_after)
  appendListParam(search, 'date_joined_before', params.date_joined_before)
  appendListParam(search, 'last_login_after', params.last_login_after)
  appendListParam(search, 'last_login_before', params.last_login_before)
  appendListParam(search, 'never_logged_in', params.never_logged_in)
  appendListParam(search, 'search', params.search)
  appendListParam(search, 'ordering', params.ordering)
  const qs = search.toString()
  const path = qs ? `/accounts/users/?${qs}` : '/accounts/users/'
  return apiRequest<PaginatedUsers>(path)
}

export async function fetchUser(uuid: string): Promise<UserListItem> {
  return apiRequest<UserListItem>(`/accounts/users/${uuid}/`)
}

export async function updateUser(
  uuid: string,
  payload: UserProfileUpdatePayload,
): Promise<UserListItem> {
  const user = await apiRequest<UserListItem>(`/accounts/users/${uuid}/`, {
    method: 'PUT',
    body: payload,
  })
  invalidateApiCacheByPrefix('/accounts/users')
  return user
}

export async function deleteUser(uuid: string): Promise<void> {
  await apiRequest(`/accounts/users/${uuid}/`, { method: 'DELETE' })
  invalidateApiCacheByPrefix('/accounts/users')
}

export async function createUser(payload: AdminUserCreatePayload): Promise<Profile> {
  const profile = await apiRequest<Profile>('/accounts/register/', {
    method: 'POST',
    body: payload,
  })
  invalidateApiCacheByPrefix('/accounts/users')
  return profile
}

export async function resetUserPassword(
  uuid: string,
  payload: SetPasswordPayload,
): Promise<void> {
  await apiRequest(`/accounts/users/${uuid}/reset-password/`, {
    method: 'POST',
    body: payload,
    json: false,
  })
}
