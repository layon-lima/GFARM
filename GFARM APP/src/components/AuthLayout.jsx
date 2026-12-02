import React from "react";
import GfarmMark from "@/components/GfarmMark";

export default function AuthLayout({ icon: Icon, logoSrc, title, subtitle, footer, children }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-10">
          {logoSrc ? (
            logoSrc === "/icons/gfarm-icon.svg" ? <GfarmMark alt="GFARM" className="mx-auto mb-4 h-20 w-20 object-contain" /> : <img src={logoSrc} alt="GFARM" className="mx-auto mb-4 h-20 w-20 object-contain" />
          ) : Icon ? (
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary mb-4">
              <Icon className="w-7 h-7 text-primary-foreground" aria-hidden="true" />
            </div>
          ) : null}
          <h1 className="text-3xl font-bold tracking-tight text-foreground">{title}</h1>
          {subtitle && <p className="text-muted-foreground mt-2">{subtitle}</p>}
        </div>
        <div className="bg-card rounded-2xl shadow-sm border border-border p-8">
          {children}
        </div>
        {footer && (
          <p className="text-center text-sm text-muted-foreground mt-6">{footer}</p>
        )}
      </div>
    </div>
  );
}
