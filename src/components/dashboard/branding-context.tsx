"use client";

import { createContext, useContext } from "react";

const BrandingContext = createContext("AI Risk Desk");

export function BrandingProvider({ appName, children }: { appName: string; children: React.ReactNode }) {
  return <BrandingContext.Provider value={appName}>{children}</BrandingContext.Provider>;
}

export function useInitialAppName() {
  return useContext(BrandingContext);
}
