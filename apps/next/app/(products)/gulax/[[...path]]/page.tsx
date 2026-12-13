import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'gereji' product at /gulax/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['gulax', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('gereji', ['gulax', ...path]);
}
