import { AddonGate } from "@/components/yard-addon/addon-gate"

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AddonGate needs={["yard", "wash"]}>{children}</AddonGate>
}
