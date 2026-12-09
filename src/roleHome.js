export function roleHome(role) {
  if (role === 'admin') return '/admin';
  if (role === 'teacher') return '/manage';
  return '/dashboard';
}
