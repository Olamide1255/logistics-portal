import { redirect } from 'next/navigation';

// Keep legacy bookmarks working while maintaining one canonical employee
// administration screen and permission implementation.
export default function LegacyAdminPage(): never {
  redirect('/dashboard/employees');
}
