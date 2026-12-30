import { useMemo, useState } from 'react';
import type { InventoryItem } from '@/lib/inventory';

const plain = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Escoger un insumo escribiendo para buscar (ej. "pollo"). Muestra solo los que coinciden. */
export function ItemPicker({ items, value, onChange, label = 'Insumo' }: { items: InventoryItem[]; value: string; onChange: (id: string) => void; label?: string }) {
  const [query, setQuery] = useState('');
  const selected = items.find((item) => item.id === value);
  const matches = useMemo(() => {
    const words = plain(query).split(/\s+/).filter(Boolean);
    return items.filter((item) => item.is_active && words.every((word) => plain(item.name).includes(word))).slice(0, 40);
  }, [items, query]);

  return (
    <div className="item-picker">
      <label>{label}
        <input value={query} onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)} placeholder="Escribe para buscar (ej. pollo, cilantro)" />
      </label>
      {selected && <p className="muted" style={{ margin: '4px 0' }}>Escogido: <strong>{selected.name}</strong> ({selected.unit}) · <button type="button" className="outline-button" onClick={() => onChange('')}>Quitar</button></p>}
      <div role="listbox" aria-label="Insumos" style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
        {matches.length === 0 && <small className="muted">No hay insumos que coincidan.</small>}
        {matches.map((item) => (
          <button key={item.id} type="button" role="option" aria-selected={item.id === value} className={`chip ${item.id === value ? 'active' : ''}`} style={{ justifyContent: 'space-between', textAlign: 'left' }}
            onClick={() => onChange(item.id)}>{item.name} <small>({item.unit})</small></button>
        ))}
      </div>
    </div>
  );
}
