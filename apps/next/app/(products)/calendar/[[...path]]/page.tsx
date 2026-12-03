import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'calendar' product at /calendar/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['calendar', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('calendar', ['calendar', ...path]);
}
