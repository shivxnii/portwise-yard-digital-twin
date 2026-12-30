import { Suspense, lazy } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import AppShell from "@/pages/AppShell";
import HomePage from "@/pages/HomePage";
import Overview from "@/pages/Overview";
import NotFound from "@/pages/NotFound";

const ContainerPage = lazy(() => import("@/pages/ContainerPage"));
const YardPage = lazy(() => import("@/pages/YardPage"));
const CranesPage = lazy(() => import("@/pages/CranesPage"));
const DevicesPage = lazy(() => import("@/pages/DevicesPage"));
const SettingsPage = lazy(() => import("@/pages/SettingsPage"));
const PhonePage = lazy(() => import("@/pages/PhonePage"));
const ConnectPage = lazy(() => import("@/pages/ConnectPage"));

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<HomePage />} />
            <Route path="overview" element={<Overview />} />
            <Route path="container/:id" element={<ContainerPage />} />
            <Route path="yard/:blockId?" element={<YardPage />} />
            <Route path="cranes" element={<CranesPage />} />
            <Route path="devices" element={<DevicesPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="connect" element={<ConnectPage />} />
            <Route path="phone" element={<PhonePage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
