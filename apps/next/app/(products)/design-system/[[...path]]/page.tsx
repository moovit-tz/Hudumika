import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'design-system' product at /design-system/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['design-system', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('design-system', ['design-system', ...path]);
}
