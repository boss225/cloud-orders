import { redirect } from 'next/navigation';

export default function LegacyMenuRedirectPage() {
  redirect('/admin/menu');
}
