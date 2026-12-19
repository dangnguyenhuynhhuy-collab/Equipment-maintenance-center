import bcrypt from 'bcryptjs'

const SALT_ROUNDS = 10

/**
 * Passwords that have been published (README, .env.example, docker-compose).
 * An account still using one of them must change its password before it can
 * use the system.
 */
export const KNOWN_DEFAULT_PASSWORDS = ['Oac@2026', 'change_me_now']

/** Synchronous hash - only for CLI scripts (seed / migration). */
export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, SALT_ROUNDS)
}

export function hashPasswordAsync(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS)
}

export function verifyPassword(plain: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(plain, hash)
  } catch {
    return false
  }
}

export async function verifyPasswordAsync(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash)
  } catch {
    return false
  }
}

// used when the username does not exist, so a failed login always costs one
// bcrypt comparison and response time does not reveal valid usernames
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', SALT_ROUNDS)

export async function burnPasswordCheck(plain: string): Promise<void> {
  await verifyPasswordAsync(plain, DUMMY_HASH)
}

export function usesKnownDefaultPassword(hash: string): boolean {
  return KNOWN_DEFAULT_PASSWORDS.some((candidate) => verifyPassword(candidate, hash))
}

/**
 * Password policy / 密码规则: at least 10 characters, letters and digits,
 * not the username and not a published default password.
 * Returns a bilingual error message, or null when the password is accepted.
 */
export function validatePasswordPolicy(password: string, username: string): string | null {
  if (password.length < 10) {
    return 'Mật khẩu phải có ít nhất 10 ký tự / 密码至少需要 10 个字符'
  }
  if (password.length > 128) {
    return 'Mật khẩu tối đa 128 ký tự / 密码最多 128 个字符'
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Mật khẩu phải có cả chữ và số / 密码必须同时包含字母和数字'
  }
  if (username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    return 'Mật khẩu không được chứa tên đăng nhập / 密码不能包含用户名'
  }
  if (KNOWN_DEFAULT_PASSWORDS.some((item) => item.toLowerCase() === password.toLowerCase())) {
    return 'Không được dùng mật khẩu mặc định / 不能使用默认密码'
  }
  return null
}
