import { Link } from "react-router-dom";
import { Card, SidePanel, btnPrimary } from "@/components/yard/layout";

export default function NotFound() {
  return (
    <SidePanel>
      <Card>
        <p className="text-[16px] font-bold text-ink">Page not found</p>
        <Link to="/" className={`${btnPrimary} mt-3`}>Back to the yard</Link>
      </Card>
    </SidePanel>
  );
}
