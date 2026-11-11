import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isAdminAuthed } from '@/lib/admin/auth';
import { isSupabaseConfigured } from '@/lib/supabase/server';
import { listHomeBanners } from '@/lib/admin/resource-data';
import AdminShell from '@/components/admin/AdminShell';
import HomeBannersManager from '@/components/admin/HomeBannersManager';

export const metadata: Metadata = {
  title: '首页 Banner · 管理后台',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function AdminBannersPage() {
  if (!(await isAdminAuthed())) redirect('/admin/login');

  const rows = await listHomeBanners();

  return (
    <AdminShell active="banners" title="首页 Banner" dbConfigured={isSupabaseConfigured()}>
      <div className="mt-1">
        <HomeBannersManager rows={rows} />
      </div>
    </AdminShell>
  );
}
