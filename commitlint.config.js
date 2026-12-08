/**
 * Conventional Commits 规则：类型限定为标准集合，描述不能为空。
 * 本地 husky 钩子与 CI 的提交消息校验共用这份配置。
 */
export default {
  extends: ['@commitlint/config-conventional'],
}
