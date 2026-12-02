import QuickCreateField from '@/components/QuickCreateField';
import { useState, useRef, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';

// Combobox de fornecedor baseado no Popover nativo do Radix. O Popover se
// registra como "ramo" do DismissableLayer do Dialog pai, permitindo que os
// itens sejam clicados normalmente dentro de um Dialog modal.
export default function FornecedorCombobox({
  value,
  onChange,
  suggestions = [],
  placeholder,
  id,
  className,
  quickCreate = 'fornecedor',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);
  const lastQuery = useRef('');

  const filtered = useMemo(() => {
    const q = (query || '').toLowerCase().trim();
    if (!q) return suggestions.slice(0, 50);
    return suggestions.filter((s) => s && s.toLowerCase().includes(q)).slice(0, 50);
  }, [suggestions, query]);

  function pick(s) {
    lastQuery.current = '';
    setOpen(false);
    setQuery('');
    onChange(s);
  }

  const content = (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <Input
          id={id}
          type="text"
          autoComplete="off"
          className={cn('cursor-pointer text-left', className)}
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            const texto = e.target.value;
            lastQuery.current = texto;
            setQuery(texto);
            onChange(texto);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && !open) {
              e.preventDefault();
              setOpen(true);
            }
          }}
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-[var(--radix-popover-trigger-width)] min-w-[240px] p-0 data-[state=closed]:hidden"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div className="p-2 border-b">
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => { lastQuery.current = e.target.value; setQuery(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              const exact = filtered.find(s => s.toLocaleLowerCase('pt-BR') === query.trim().toLocaleLowerCase('pt-BR'));
              if (exact || filtered.length === 1) pick(exact || filtered[0]);
            }}
            autoComplete="off"
            placeholder="Buscar fornecedor..."
            className="h-8 text-sm"
          />
        </div>
        <div className="max-h-60 overflow-auto scrollbar-thin py-1">
          {filtered.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Nenhum resultado.</p>
          ) : (
            filtered.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => pick(s)}
                className={cn(
                  'flex items-center w-full px-3 py-1.5 text-sm text-left hover:bg-accent truncate',
                  s === value && 'bg-accent'
                )}
              >
                {s}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
  return quickCreate ? <QuickCreateField config={quickCreate} text={lastQuery.current || query || value} onCreated={r => pick(r.nome)}>{content}</QuickCreateField> : content;
}