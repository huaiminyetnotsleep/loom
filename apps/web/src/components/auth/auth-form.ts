/**
 * 登录表单与初始化表单共用同一个隐藏用户名：浏览器和密码管理器按
 * 「当前域名 + loom-admin」保存唯一一条凭据，以后改密码时更新同一条记录。
 * 取 Loom 专属值，避免与其他站点或同名账号的保存项混淆。
 */
export const AUTH_USERNAME = 'loom-admin'

export interface AuthFormValues {
  password: string
  /** 初始化表单的确认密码；登录模式为空字符串。 */
  confirm: string
  /** 初始化令牌；登录模式为空字符串。 */
  setupToken: string
}

/**
 * 从表单 DOM 读取真实提交值：浏览器自动填充可能不触发 onChange，
 * 只依赖 React state 会漏掉密码管理器填入的内容。
 */
export function readSubmittedValues(data: FormData): AuthFormValues {
  const read = (name: string): string => {
    const value = data.get(name)
    return typeof value === 'string' ? value : ''
  }
  return {
    password: read('password'),
    confirm: read('confirmPassword'),
    setupToken: read('setupToken'),
  }
}
