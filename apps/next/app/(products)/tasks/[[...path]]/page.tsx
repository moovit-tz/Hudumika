import { productMetadata, renderProduct } from '../../load';

// Generated from app/(products)/products.ts: the 'tasks' product at /tasks/….
// Per visitor (reads the session cookie), so rendered per request.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { path = [] } = await params;
  return productMetadata(['tasks', ...path]);
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return renderProduct('tasks', ['tasks', ...path]);
}
