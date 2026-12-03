import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'cloud' product at /cloud/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['cloud', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('cloud', ['cloud', ...path]);
}
