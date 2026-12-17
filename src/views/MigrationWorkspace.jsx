// ============================================================
// MigrationWorkspace.jsx — one sidebar entry for SAP migration work:
// migration projects, Fit-Gap register, transports and testing.
// ============================================================

import { useState, useEffect } from "react";
import { ArrowRightLeft, FlaskConical, GitCompare, Milestone } from "lucide-react";
import { useT } from "../i18n/index.jsx";
import { MigrationHub } from "./MigrationViews.jsx";
import { FitGapView } from "./FitGapView.jsx";
import { TransportView } from "./TransportView.jsx";
import { TestingView } from "./TestingView.jsx";

const TABS = [
  { id: "projects",  Icon: Milestone,      labelKey: "migws.tab_projects" },
  { id: "fitgap",    Icon: GitCompare,     labelKey: "nav.fitgap" },
  { id: "transport", Icon: ArrowRightLeft, labelKey: "nav.transport" },
  { id: "testing",   Icon: FlaskConical,   labelKey: "nav.testing" },
];

export function MigrationWorkspace({ auth, initialTab = "projects" }) {
  const { t } = useT();
  const [tab, setTab] = useState(initialTab);
  useEffect(() => { setTab(initialTab); }, [initialTab]);

  return (
    <div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 mb-4 border-b" style={{ borderColor: "var(--t-border)" }}>
        {TABS.map(({ id, Icon, labelKey }) => {
          const active = tab === id;
          return (
            <button key={id} onClick={() => setTab(id)}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors"
              style={active
                ? { borderColor: "#3B82F6", color: "var(--t-text-accent)" }
                : { borderColor: "transparent", color: "var(--t-text2)" }}>
              <Icon size={15} />
              {t(labelKey)}
            </button>
          );
        })}
      </div>
      {tab === "projects"  && <MigrationHub auth={auth} />}
      {tab === "fitgap"    && <FitGapView auth={auth} />}
      {tab === "transport" && <TransportView auth={auth} />}
      {tab === "testing"   && <TestingView auth={auth} />}
    </div>
  );
}

export default MigrationWorkspace;
