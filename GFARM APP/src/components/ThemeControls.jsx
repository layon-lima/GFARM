import { Palette, Check, Sun, Moon } from 'lucide-react';
import { ERP_THEMES } from '@/lib/erpTheme';

export default function ThemeControls({
  theme,
  mode,
  onThemeChange,
  onModeChange,
  compact = false,
  showMode = true,
}) {
  return (
    <div
      className={`erp-theme-control ${
        compact ? 'is-compact' : ''
      }`}
    >
      <div className="erp-theme-control__head">
        <span className="erp-theme-control__title">
          <Palette className="h-4 w-4" />
          Aparência
        </span>

        <span className="erp-theme-control__current">
          {
            ERP_THEMES.find(
              (item) => item.id === theme
            )?.label || 'Novo Horizonte'
          }
        </span>
      </div>

      <div className="erp-theme-control__themes">
        {ERP_THEMES.map((item) => {
          const active = item.id === theme;

          return (
            <button
              key={item.id}
              type="button"
              className={`erp-theme-choice ${
                active ? 'is-active' : ''
              }`}
              onClick={() =>
                onThemeChange(item.id)
              }
              title={item.label}
              aria-pressed={active}
            >
              <span
                className="erp-theme-choice__swatch"
                style={{
                  background: item.swatch,
                }}
              />

              <span className="erp-theme-choice__label">
                {item.shortLabel}
              </span>

              {active && (
                <Check className="erp-theme-choice__check h-3.5 w-3.5" />
              )}
            </button>
          );
        })}
      </div>

      {showMode && <div className="erp-theme-mode">
        <button
          type="button"
          className={
            mode === 'light'
              ? 'is-active'
              : ''
          }
          onClick={() =>
            onModeChange('light')
          }
          aria-pressed={mode === 'light'}
        >
          <Sun className="h-3.5 w-3.5" />
          Claro
        </button>

        <button
          type="button"
          className={
            mode === 'dark'
              ? 'is-active'
              : ''
          }
          onClick={() =>
            onModeChange('dark')
          }
          aria-pressed={mode === 'dark'}
        >
          <Moon className="h-3.5 w-3.5" />
          Escuro
        </button>
      </div>}
    </div>
  );
}
