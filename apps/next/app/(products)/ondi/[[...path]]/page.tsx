import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'ondi' product at /ondi/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['ondi', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('ondi', ['ondi', ...path]);
}
