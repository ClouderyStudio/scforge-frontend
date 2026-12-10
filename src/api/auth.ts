/** 会话与登录端点（ClouderyApi Modules/Identity，自建身份中心）。 */
import { http } from './http'
import type { AccountUser, IdentityConfig } from './types'

interface CallbackResponse {
  success: boolean
  message?: string
  /**
   * 仅 Casdoor 通道（灰度回滚期间）下发。
   * 自建身份中心通道只回 `{ success, message }`，用户资料需要再查一次 `/identity/auth/me`。
   */
  user?: AccountUser
}

export const authApi = {
  /** 自建身份中心的授权参数 + 本 API 的回调地址。 */
  config: () => http.get<{ success: boolean } & IdentityConfig>('/identity/auth/config'),

  /** One-time OAuth state, mirrored into an HttpOnly cookie server-side. */
  state: () => http.get<{ success: boolean; state: string }>('/identity/auth/state'),

  /**
   * 用授权码换 Cookie 会话，并返回登录用户。
   *
   * 自建通道的响应体只有 `{ success, message }`，没有 `user`；直接读
   * `result.user.username` 会抛 "Cannot read properties of undefined"。
   * 这里统一补齐用户资料，调用方拿到的永远是 `AccountUser`。
   */
  async callback(code: string, state: string, redirectUri: string): Promise<AccountUser> {
    const result = await http.post<CallbackResponse>('/identity/auth/callback', {
      code,
      state,
      redirectUri,
    })

    if (result.success === false) {
      throw new Error(result.message || '登录失败，请重试。')
    }

    let user = result.user
    if (!user) {
      // `/me` 在会话未建立时是 401；吞掉这个错误，交给下面给出可操作的提示。
      user = (await authApi.me().catch(() => null)) ?? undefined
    }
    if (!user?.username) {
      // 会话没建立起来时最常见的原因是浏览器拒收 Cookie（第三方 Cookie 拦截 / 隐私模式）。
      throw new Error('登录已完成，但没能读到账号信息（可能是浏览器拦截了 Cookie），请重试。')
    }
    return user
  },

  /**
   * 当前来源的登录态：`/status` 会校验站点授权凭证，未在该站点完成过授权的会话
   * 一律按未登录处理（见后端 `CheckStatus` 的 `HasSiteGrant`）。UI 登录态以它为准。
   */
  async status(): Promise<AccountUser | null> {
    const result = await http.get<{ success: boolean; isAuthenticated?: boolean; user?: AccountUser }>(
      '/identity/auth/status',
    )
    return result.isAuthenticated && result.user ? result.user : null
  },

  /** 会话对应的账号，不校验站点授权凭证；仅用于刚完成回调、凭证已随响应种下的场景。 */
  async me(): Promise<AccountUser | null> {
    const result = await http.get<{ success: boolean; user?: AccountUser }>('/identity/auth/me')
    return result.user ?? null
  },

  /** 退出本应用。`logoutUrl` 仅在仍走 Casdoor 通道时非空，自建通道为 null。 */
  logout: () =>
    http.post<{
      success: boolean
      message: string
      logoutUrl: string | null
      /** 过渡期别名，后端下一版删除。 */
      casdoorLogoutUrl?: string | null
    }>('/identity/auth/logout', {}),
}
