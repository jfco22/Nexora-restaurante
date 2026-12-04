import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import './menu-pdf.css';

export type MenuPdfProduct = { id: string; name: string; description: string; price: number; category: string; image: string };

const DELIVERY_PHONE = '3143575333';
const CATEGORY_ORDER = ['hamburguesas', 'perros calientes', 'sándwiches', 'onces y entradas', 'bebidas', 'bebidas calientes', 'licores'];
const SHEET_WIDTH = 810;

const money = (value: number): string => `$ ${Math.round(value).toLocaleString('es-CO')}`;
const norm = (text: string): string => text.trim().toLowerCase();
const SIZE_PATTERN = /\s+(\d+)\s*oz$/i;

type Group = { category: string; items: MenuPdfProduct[] };

/** Agrupa por categoría, en el orden de la carta del Taita; las categorías nuevas van antes de Bebidas. */
function groupByCategory(products: MenuPdfProduct[]): Group[] {
  const map = new Map<string, MenuPdfProduct[]>();
  for (const product of products) {
    if (/combo/i.test(product.category)) continue; // los combos son solo del personal
    map.set(product.category, [...(map.get(product.category) ?? []), product]);
  }
  const rank = (name: string): number => {
    const index = CATEGORY_ORDER.indexOf(norm(name));
    return index === -1 ? CATEGORY_ORDER.indexOf('bebidas') - 0.5 : index;
  };
  return Array.from(map.entries()).map(([category, items]) => ({ category, items })).sort((a: Group, b: Group) => rank(a.category) - rank(b.category));
}

function SectionTitle({ children }: { children: string }) {
  return <h2 className="mp-title"><span>✦</span>{children}<span>✦</span></h2>;
}

function CardSection({ group }: { group: Group }) {
  return (
    <section className="mp-section">
      <SectionTitle>{group.category}</SectionTitle>
      <div className="mp-cards">
        {group.items.map((item: MenuPdfProduct) => (
          <article className="mp-card" key={item.id}>
            <img src={item.image} alt="" />
            <h3>{item.name}</h3>
            {item.description && <p>{item.description}</p>}
            <span className="mp-price">{money(item.price)}</span>
          </article>
        ))}
      </div>
    </section>
  );
}

function DrinksSection({ group }: { group: Group }) {
  // Jugos y limonadas con tamaños (10 Oz / 16 Oz) comparten fila con dos precios.
  const sized = new Map<string, { description: string; prices: Map<number, number> }>();
  const single: MenuPdfProduct[] = [];
  for (const item of group.items) {
    const match = item.name.match(SIZE_PATTERN);
    if (!match) { single.push(item); continue; }
    const base = item.name.replace(SIZE_PATTERN, '');
    const entry = sized.get(base) ?? { description: item.description, prices: new Map<number, number>() };
    entry.prices.set(Number(match[1]), item.price);
    sized.set(base, entry);
  }
  const sizes = Array.from(new Set(Array.from(sized.values()).flatMap((entry) => Array.from(entry.prices.keys())))).sort((a: number, b: number) => a - b);
  return (
    <section className="mp-section">
      <SectionTitle>{group.category}</SectionTitle>
      <div className="mp-panel mp-panel-col">
        {sized.size > 0 && (
          <table className="mp-table">
            <thead><tr><th />{sizes.map((size: number) => <th key={size}>{size} Oz</th>)}</tr></thead>
            <tbody>
              {Array.from(sized.entries()).map(([name, entry]) => (
                <tr key={name}>
                  <td><strong>{name}</strong>{entry.description && <small>{entry.description}</small>}</td>
                  {sizes.map((size: number) => <td key={size} className="mp-num">{entry.prices.has(size) ? money(entry.prices.get(size) ?? 0) : ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {single.length > 0 && (
          <table className="mp-table">
            <tbody>
              {single.map((item: MenuPdfProduct) => (
                <tr key={item.id}><td><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}</td><td className="mp-num">{money(item.price)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function ListSection({ group }: { group: Group }) {
  const withPhoto = /caliente/i.test(group.category) && group.items[0]?.image;
  return (
    <section className="mp-section">
      <SectionTitle>{group.category}</SectionTitle>
      <div className={`mp-panel ${withPhoto ? 'mp-panel-photo' : ''}`}>
        {withPhoto && <img className="mp-photo" src={group.items[0].image} alt="" />}
        <table className="mp-table">
          <tbody>
            {group.items.map((item: MenuPdfProduct) => (
              <tr key={item.id}><td><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}</td><td className="mp-num">{money(item.price)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Menú para imprimir o guardar como PDF, con el diseño del Taita. Se arma con la carta actual de la base de datos. */
export function MenuPdfView({ products, onClose }: { products: MenuPdfProduct[]; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => groupByCategory(products), [products]);

  useEffect(() => {
    document.body.classList.add('printing-menu');
    return () => document.body.classList.remove('printing-menu');
  }, []);

  const download = async (): Promise<void> => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    setBusy(true);
    const images = Array.from(sheet.querySelectorAll('img'));
    await Promise.all(images.map((img: HTMLImageElement) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
    // Una sola hoja larga del ancho del menú (Chrome); otros navegadores la parten en páginas sin cortar tarjetas.
    const style = document.createElement('style');
    style.textContent = `@page { size: ${SHEET_WIDTH}px ${Math.ceil(sheet.scrollHeight) + 2}px; margin: 0; }`;
    document.head.appendChild(style);
    const previousTitle = document.title;
    document.title = 'Menú El Taita';
    window.print();
    document.title = previousTitle;
    style.remove();
    setBusy(false);
  };

  return createPortal(
    <div className="mp-layer" role="dialog" aria-modal="true" aria-label="Menú en PDF">
      <div className="mp-toolbar">
        <p>Vista del menú con la carta actual. En el cuadro de impresión elige <b>Guardar como PDF</b> y activa <b>Imprimir fondos</b>.</p>
        <button className="primary-button" type="button" onClick={() => void download()} disabled={busy}><Download size={16} /> {busy ? 'Preparando…' : 'Descargar PDF'}</button>
        <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="mp-scroll">
        <div className="mp-sheet" ref={sheetRef} style={{ width: SHEET_WIDTH }}>
          <img className="mp-logo" src="/menu-pdf/logo.jpg" alt="El Taita" />
          <div className="mp-menu-line"><i /><img src="/menu-pdf/menu-title.jpg" alt="Menú" /><i /></div>
          {groups.map((group: Group) => {
            const name = norm(group.category);
            if (name === 'bebidas') return <DrinksSection key={group.category} group={group} />;
            if (name === 'licores' || name === 'bebidas calientes') return <ListSection key={group.category} group={group} />;
            return <CardSection key={group.category} group={group} />;
          })}
          <footer className="mp-footer"><span>DOMICILIOS</span><strong>{DELIVERY_PHONE}</strong></footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
