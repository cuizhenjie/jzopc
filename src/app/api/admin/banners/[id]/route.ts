import { homeBannerPatchToRow, homeBannerPatchSchema } from '@/lib/admin/resource-configs';
import { createResourceItemApi } from '@/lib/admin/resource-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const { GET, PATCH, DELETE } = createResourceItemApi({
  table: 'home_banners',
  pk: 'id',
  schema: homeBannerPatchSchema,
  toRow: homeBannerPatchToRow,
  revalidate: ['/'],
});
