import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Download,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  ChevronDown,
  Clock3,
  Coffee,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  MapPin,
  Megaphone,
  Menu as MenuIcon,
  Minus,
  Plus,
  ReceiptText,
  Search,
  ShoppingBag,
  Sparkles,
  Table2,
  Ticket,
  Upload,
  Utensils,
  Users,
  WalletCards,
  X,
  Banknote,
} from 'lucide-react';
import { canOpen, canSeeMoneyFigures, cashViewOnly, kitchenViewOnly, type ScreenId } from '@/lib/permissions';
import { fetchCreditCustomersBasic, type CreditCustomerBasic } from '@/lib/credit';
import { OPENED_FROM_RECOVERY_LINK, RECOVERY_LINK_PROBLEM, supabase } from '@/lib/supabase';
import { formatCurrency } from '@/lib/format';
import { SalonView } from '@/components/salon/SalonView';
import { CashShiftPanel } from '@/components/caja/CashShiftPanel';
import { ExpenseRequestsView } from '@/components/gastos/ExpenseRequestsView';
import { StaffMealsView } from '@/components/comidas/StaffMealsView';
import { LoyaltyView } from '@/components/loyalty/LoyaltyView';
import { CouponsView } from '@/components/coupons/CouponsView';
import { CouponField } from '@/components/coupons/CouponField';
import { CustomerFields, emptyCustomer, type CustomerInput } from '@/components/loyalty/CustomerFields';
import { guestPromoConsent, isValidPhone, phoneDigits, setOrderCustomer } from '@/lib/customers';
import { applyCoupon, previewCoupon } from '@/lib/coupons';
import { LoyaltyCardPage } from '@/components/loyalty/LoyaltyCardPage';
import { CashierOrders } from '@/components/caja/CashierOrders';
import { KitchenBoard } from '@/components/cocina/KitchenBoard';
import '@/components/carta/menu-availability.css';
import '@/components/carta/order-charge.css';
import { InventoryView } from '@/components/inventory/InventoryView';
import { InventoryImportDialog } from '@/components/inventory/InventoryImportDialog';
import { MenuImportExportDialog } from '@/components/inventory/MenuImportExportDialog';
import { CombosDialog } from '@/components/menu/CombosDialog';
import { ProductFormDialog } from '@/components/menu/ProductFormDialog';
import { ProductEditDialog } from '@/components/menu/ProductEditDialog';
import { MenuPdfView } from '@/components/menu/MenuPdfView';
import { CreditView } from '@/components/credit/CreditView';
import { fetchOpenCashShift, formatOpenedAt, type CashShiftSummary } from '@/lib/cashShift';
import { MANAGING_ROLES, roleLabels } from '@/lib/staffRoles';
import { TeamView } from '@/components/equipo/TeamView';
import { ForgotPasswordScreen } from '@/components/auth/ForgotPasswordScreen';
import { PasswordForm, ResetPasswordScreen } from '@/components/auth/ResetPasswordScreen';
import { useDashboardData, methodLabels } from '@/lib/dashboardData';
import { OptionPickerDialog } from '@/components/salon/OptionPickerDialog';
import { OfflineStatusBar } from '@/components/OfflineStatusBar';
import { HoursView } from '@/components/horas/HoursView';
import { fetchFreshness, type FreshnessRow } from '@/lib/freshness';
import { fetchInsights } from '@/lib/assistant';
import { SalesView } from '@/components/finanzas/SalesView';
import { PurchasesExpensesView } from '@/components/finanzas/PurchasesExpensesView';
import { ReportsView } from '@/components/finanzas/ReportsView';
import { CostsView } from '@/components/finanzas/CostsView';
import { HourlyView } from '@/components/finanzas/HourlyView';
import { AdminAccountsView } from '@/components/admin/AdminAccountsView';
import { OpenOrdersView } from '@/components/caja/OpenOrdersView';
import { MarketingView } from '@/components/marketing/MarketingView';
import { ShiftPill } from '@/components/horas/ShiftPill';
import { DeviceGate } from '@/components/horas/DeviceGate';
import { useWorkTracking } from '@/lib/useWorkTracking';
import { deviceRequiredFor, getDeviceToken } from '@/lib/workTime';
import { checkDevice } from '@/lib/workTimeApi';
import { readCache, writeCache } from '@/lib/offline/cache';
import { addSale, newClientId, removeSale, methodLabel, type OfflineMethod, type OfflineSale } from '@/lib/offline/salesStore';
import { useConnectivity, useOfflineSales } from '@/lib/offline/useOffline';
import { cartItems, cartKey, cartQuantityOfProduct, choiceNames, parseCartKey, useProductOptions, type ProductOptionMap } from '@/lib/productOptions';

type View = 'comidas' | 'lealtad' | 'cupones' | 'cuentas' | 'abiertos' | 'marketing' | 'inicio' | 'salon' | 'carta' | 'caja' | 'cocina' | 'inventario' | 'perfil' | 'equipo' | 'horas' | 'ventas' | 'gastos' | 'solicitudes' | 'reportes' | 'costos' | 'horario' | 'mesas';

type Product = {
  id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  image: string;
  servings: number | null;
};

type OrderSubmitResult = { ok: true; orderNumber: number } | { ok: false; message: string };

type UserProfile = {
  display_name: string;
  role: string;
};

const greetingForHour = (): string => {
  const hour = new Date().getHours();
  if (hour < 12) return 'Buenos días';
  if (hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
};

const FALLBACK_PRODUCT_IMAGE = 'https://images.pexels.com/photos/23086/food-restaurant-kitchen-meat-23086.jpg?auto=compress&cs=tinysrgb&h=650&w=940';

/** Enlace personal de la tarjeta de lealtad: https://tu-direccion/?tarjeta=CODIGO (el cliente no inicia sesión). */
const LOYALTY_TOKEN = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tarjeta') : null;
/** Enlace para el código QR: https://tu-direccion/menu (también funciona ?menu). Abre la carta para clientes sin pedir ingreso. */
const IS_MENU_LINK = typeof window !== 'undefined'
  && (window.location.pathname.replace(/\/+$/, '') === '/menu' || new URLSearchParams(window.location.search).has('menu'));

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [guestMode, setGuestMode] = useState(IS_MENU_LINK);
  const [authLoading, setAuthLoading] = useState(true);
  const [view, setView] = useState<View>('inicio');
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const productOptions = useProductOptions();
  const online = useConnectivity();
  const offlineSales = useOfflineSales(Boolean(session), online);
  const tracking = useWorkTracking(session);
  const [dataError, setDataError] = useState<string | null>(null);
  const [orderMessage, setOrderMessage] = useState<string | null>(null);
  const [category, setCategory] = useState('Todos');
  const [search, setSearch] = useState('');
  const [kitchenCount, setKitchenCount] = useState('0');
  const [creditPendingCount, setCreditPendingCount] = useState(0);
  const [chargeCustomers, setChargeCustomers] = useState<CreditCustomerBasic[]>([]);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [cashShift, setCashShift] = useState<CashShiftSummary | null>(null);
  const [cashPanelOpen, setCashPanelOpen] = useState(false);
  const [cashChecked, setCashChecked] = useState(false);
  const [forgotPassword, setForgotPassword] = useState(RECOVERY_LINK_PROBLEM);
  const [navOpen, setNavOpen] = useState(false);
  const [recovering, setRecovering] = useState(OPENED_FROM_RECOVERY_LINK);
  const [importOpen, setImportOpen] = useState(false);
  const [menuImportOpen, setMenuImportOpen] = useState(false);
  const [combosOpen, setCombosOpen] = useState(false);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [comboToEdit, setComboToEdit] = useState<string | null>(null);
  const [menuPdfOpen, setMenuPdfOpen] = useState(false);
  const [locationName, setLocationName] = useState('El Taita');
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState('');
  const [locationError, setLocationError] = useState<string | null>(null);

  useEffect(() => {
    const loadSession = async (): Promise<void> => {
      const { data } = await supabase.auth.getSession();
      setSession(data.session);
      setAuthLoading(false);
    };

    void loadSession();
    const { data: authSubscription } = supabase.auth.onAuthStateChange((event, nextSession: Session | null) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(nextSession);
      setAuthLoading(false);
      if (!nextSession) setProfile(null);
    });

    return () => authSubscription.subscription.unsubscribe();
  }, []);

  const loadCatalog = useCallback(async (): Promise<void> => {
    const [categoriesResult, productsResult, availabilityResult] = await Promise.all([
      supabase.from('nexora_categories').select('id, name').eq('is_active', true).order('sort_order'),
      supabase.from('nexora_products').select('id, category_id, name, description, price_cop, image_url').eq('is_active', true).eq('is_available', true).order('created_at'),
      supabase.rpc('get_nexora_menu_availability'),
    ]);

    if (categoriesResult.error || productsResult.error || availabilityResult.error) {
      const cached = readCache<Product[]>('catalog');
      if (cached) {
        setProducts(cached.value);
        setDataError(`Sin conexión con el servidor: se muestra la carta guardada el ${new Date(cached.savedAt).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Los agotados pueden no estar al día.`);
      } else {
        setDataError('No pudimos cargar la carta desde la base de datos.');
      }
      return;
    }

    const categoryNames = new Map<string, string>(
      (categoriesResult.data ?? []).map((category: { id: string; name: string }) => [category.id, category.name]),
    );
    const servingsByProduct = new Map<string, number | null>(
      (availabilityResult.data ?? []).map((row: { product_id: string; servings_available: number | null }) => [row.product_id, row.servings_available]),
    );
    const loadedProducts: Product[] = (productsResult.data ?? []).map((product: { id: string; category_id: string; name: string; description: string; price_cop: number; image_url: string | null }) => ({
      id: product.id,
      name: product.name,
      description: product.description,
      price: product.price_cop,
      category: categoryNames.get(product.category_id) ?? 'Carta',
      image: product.image_url?.trim() || FALLBACK_PRODUCT_IMAGE,
      servings: servingsByProduct.get(product.id) ?? null,
    }));
    setDataError(null);
    setProducts(loadedProducts);
    writeCache('catalog', loadedProducts);
  }, []);

  // La carta depende de quién entra (los combos son solo del personal), así que se recarga al iniciar o cerrar sesión.
  const signedInUserId = session?.user.id ?? null;
  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, signedInUserId]);

  useEffect(() => {
    if (!session) return;
    const loadKitchenCount = async (): Promise<void> => {
      const { count, error } = await supabase
        .from('nexora_orders')
        .select('*', { count: 'exact', head: true })
        .in('status', ['submitted', 'accepted', 'ready']);
      if (!error && count !== null) setKitchenCount(String(count));
    };
    void loadKitchenCount();
  }, [session]);

  const refreshCashShift = useCallback(async (): Promise<void> => {
    const { shift, error } = await fetchOpenCashShift();
    if (error) {
      // Sin internet no sabemos si la caja cambió: se conserva el último estado conocido.
      const cached = readCache<CashShiftSummary | null>('cash-shift');
      if (cached) { setCashShift(cached.value); setCashChecked(true); }
      return;
    }
    setCashShift(shift);
    setCashChecked(true);
    writeCache('cash-shift', shift);
  }, []);

  useEffect(() => {
    if (!session) { setCashChecked(false); return; }
    setCashChecked(false);
    void refreshCashShift();
  }, [session, refreshCashShift]);

  useEffect(() => {
    if (!session) return;
    const loadProfile = async (): Promise<void> => {
      const { data, error } = await supabase
        .from('nexora_profiles')
        .select('display_name, role')
        .eq('id', session.user.id)
        .maybeSingle();
      if (error || !data) {
        const cached = readCache<UserProfile>(`profile-${session.user.id}`);
        if (cached) setProfile(cached.value);
        return;
      }
      setProfile({ display_name: data.display_name, role: data.role });
      writeCache(`profile-${session.user.id}`, { display_name: data.display_name, role: data.role });
    };
    void loadProfile();
  }, [session]);

  useEffect(() => {
    if (!session) return;
    void supabase.rpc('get_nexora_location_name').then(({ data, error }) => {
      if (!error && typeof data === 'string' && data.trim()) setLocationName(data);
    });
  }, [session]);

  const saveLocationName = async (): Promise<void> => {
    setLocationError(null);
    const { data, error } = await supabase.rpc('set_nexora_location_name', { name_input: locationDraft });
    if (error) {
      setLocationError(/Falta aplicar|PGRST202|Could not find/i.test(error.message) ? 'Falta aplicar la actualización 40 en la base de datos.' : error.message);
      return;
    }
    if (typeof data === 'string') setLocationName(data);
    setEditingLocation(false);
  };

  // Propietario y gerente ven en el menú cuántos cargos a clientes esperan su autorización.
  const isManagerRole = Boolean(profile && MANAGING_ROLES.includes(profile.role));
  useEffect(() => {
    if (!session || !isManagerRole) { setCreditPendingCount(0); return; }
    const load = async (): Promise<void> => {
      const { data, error } = await supabase.rpc('list_nexora_credit_pending');
      if (!error) setCreditPendingCount(Array.isArray(data) ? data.length : 0);
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 30000);
    return () => window.clearInterval(timer);
  }, [session, isManagerRole, view]);
  // Cuentas por cobrar disponibles al armar un pedido en la Carta (solo quien puede cargar cuentas).
  const canChargeAccounts = Boolean(profile && ['owner', 'manager', 'cashier', 'waiter'].includes(profile.role));
  useEffect(() => {
    if (!session || !canChargeAccounts || view !== 'carta') return;
    void fetchCreditCustomersBasic().then((result) => setChargeCustomers(result.customers));
  }, [session, canChargeAccounts, view]);
  const cartChargeOptions: ChargeOptions | undefined = canChargeAccounts ? { customers: chargeCustomers, canCredit: chargeCustomers.length > 0, canPayNow: Boolean(cashShift) } : undefined;

  const cartCount = Object.values(cart).reduce((total: number, quantity: number) => total + quantity, 0);
  const cartTotal = Object.entries(cart).reduce((total: number, [key, quantity]: [string, number]) => {
    const product = products.find((item: Product) => item.id === parseCartKey(key).productId);
    return total + (product?.price ?? 0) * quantity;
  }, 0);

  const filteredProducts = useMemo(() => products.filter((product: Product) => {
    const matchesCategory = category === 'Todos' || product.category === category;
    const matchesSearch = product.name.toLowerCase().includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  }), [category, products, search]);

  const updateCart = (productId: string, change: number): void => {
    setCart((current: Record<string, number>) => {
      const nextQuantity = (current[productId] ?? 0) + change;
      if (nextQuantity <= 0) {
        const next = { ...current };
        delete next[productId];
        return next;
      }
      return { ...current, [productId]: nextQuantity };
    });
  };

  const submitOrder = async (orderCart: Record<string, number>, guestName: string | null = null, guestPhone: string | null = null, charge: CartCharge = { kind: 'caja' }, couponCode: string | null = null, promoConsent: boolean | null = null): Promise<OrderSubmitResult> => {
    if (charge.kind === 'now' && !cashShift) { const message = 'Abre la caja antes de cobrar. Toca "Caja cerrada" en el menú de la izquierda.'; setOrderMessage(message); return { ok: false, message }; }
    const items = cartItems(orderCart);
    if (items.length === 0) return { ok: false, message: 'Agrega productos antes de continuar.' };
    const requestedTotal = items.reduce((total: number, item: { product_id: string; quantity: number }) => total + (products.find((product: Product) => product.id === item.product_id)?.price ?? 0) * item.quantity, 0);
    setOrderMessage(null);
    const { data, error } = await supabase.rpc('create_nexora_order', { items, requested_total_cop: requestedTotal, guest_name_input: guestName, guest_phone_input: guestPhone });
    if (error || !data?.[0]) {
      const message = error && /inventario suficiente|no está disponible/i.test(error.message) ? error.message : 'No pudimos guardar el pedido. Revisa la conexión e inténtalo de nuevo.';
      setOrderMessage(message);
      void loadCatalog();
      return { ok: false, message };
    }
    setCart({});
    // WhatsApp del cliente: la tarjeta de lealtad se crea sola con el pedido; aquí solo se guarda si aceptó promociones.
    if (promoConsent && guestPhone && guestPhone.trim()) {
      if (session) await setOrderCustomer(data[0].order_id as string, guestName ?? '', guestPhone, true);
      else await guestPromoConsent(data[0].order_id as string);
    }
    if (couponCode) {
      const applied = await applyCoupon(data[0].order_id as string, couponCode);
      if (applied.error) {
        setOrderMessage(`Pedido #${data[0].order_number} guardado, pero el cupón no se aplicó: ${applied.error} Quedó pendiente en Caja sin descuento; puedes ponerlo allá.`);
        void loadCatalog();
        return { ok: true, orderNumber: data[0].order_number };
      }
    }
    if (charge.kind === 'credit' || charge.kind === 'now') {
      const createdId = data[0].order_id as string;
      const { error: chargeError } = charge.kind === 'credit'
        ? await supabase.rpc('approve_nexora_order_on_credit', { order_id_input: createdId, customer_id_input: charge.customerId, note_input: charge.note || null })
        : await supabase.rpc('approve_nexora_order_payment', { order_id_input: createdId, method_input: charge.method, reference_input: charge.method === 'bre_b' && charge.reference ? charge.reference : null });
      if (chargeError) {
        const reason = /inventario suficiente|ya fue aprobado|caja|permiso|cuenta activa/i.test(chargeError.message) ? chargeError.message : 'No pudimos terminar el cobro.';
        setOrderMessage(`Pedido #${data[0].order_number} guardado, pero no se pudo cobrar: ${reason} Quedó pendiente en Caja.`);
      } else {
        setOrderMessage(`Pedido #${data[0].order_number} guardado y ${charge.kind === 'credit' ? 'cargado a la cuenta' : 'cobrado'}.`);
      }
      void loadCatalog();
      return { ok: true, orderNumber: data[0].order_number };
    }
    setOrderMessage(`Pedido #${data[0].order_number} guardado correctamente.`);
    void loadCatalog();
    return { ok: true, orderNumber: data[0].order_number };
  };

  const submitOfflineSale = (method: OfflineMethod): void => {
    const items = cartItems(cart);
    if (items.length === 0) { setOrderMessage('Agrega productos antes de cobrar.'); return; }
    if (!cashShift) { setOrderMessage('Abre la caja antes de cobrar. Toca "Caja cerrada" en el menú de la izquierda.'); return; }
    const lines = Object.entries(cart).map(([key, quantity]: [string, number]) => {
      const { productId, choiceIds } = parseCartKey(key);
      const product = products.find((item: Product) => item.id === productId);
      const detail = choiceNames(productOptions[productId], choiceIds);
      return { name: `${product?.name ?? 'Producto'}${detail ? ` (${detail})` : ''}`, quantity, unit_price: product?.price ?? 0 };
    });
    const sale: OfflineSale = { clientId: newClientId(), items, lines, method, total: cartTotal, occurredAt: new Date().toISOString(), status: 'pending', message: null, attempts: 0 };
    if (!addSale(sale)) {
      setOrderMessage('No se pudo guardar la venta en este equipo (el navegador bloqueó o llenó el almacenamiento). No la des por registrada: anótala a mano.');
      return;
    }
    setCart({});
    offlineSales.refresh();
    setOrderMessage(`Venta de ${formatCurrency(cartTotal)} en ${methodLabel[method].toLowerCase()} guardada en este equipo. Subirá sola cuando vuelva el internet.`);
  };

  if (LOYALTY_TOKEN) return <LoyaltyCardPage token={LOYALTY_TOKEN} />;
  if (IS_MENU_LINK) return <GuestExperience products={products} options={productOptions} onSubmitOrder={(orderCart: Record<string, number>, name: string, phone: string, consent?: boolean) => submitOrder(orderCart, name, phone, { kind: 'caja' }, null, consent ?? null)} />;
  if (authLoading) return <div className="auth-loading">Cargando Nexora...</div>;
  if (session && recovering) return <ResetPasswordScreen onDone={() => { window.history.replaceState(null, '', window.location.pathname); setRecovering(false); }} />;
  if (!session && !guestMode && !forgotPassword) return <AuthScreen onGuestAccess={() => setGuestMode(true)} onForgotPassword={() => setForgotPassword(true)} />;
  if (!session && forgotPassword) return <ForgotPasswordScreen notice={RECOVERY_LINK_PROBLEM ? 'Ese enlace ya venció o ya se usó. Pide uno nuevo aquí abajo.' : undefined} onBack={() => setForgotPassword(false)} />;
  if (!session && guestMode) return <GuestExperience products={products} options={productOptions} onSubmitOrder={(orderCart: Record<string, number>, name: string, phone: string, consent?: boolean) => submitOrder(orderCart, name, phone, { kind: 'caja' }, null, consent ?? null)} />;

  const signOutNow = async (): Promise<void> => {
    await tracking.finish(); // cierra el turno antes de salir
    await supabase.auth.signOut();
  };
  // El personal solo puede trabajar desde un equipo asignado al restaurante.
  if (session && profile && deviceRequiredFor(profile.role)) {
    if (tracking.status === 'checking') return <div className="auth-loading">Verificando este equipo...</div>;
    if (tracking.status === 'not_authorized') return <DeviceGate onRetry={tracking.recheck} onSignOut={() => void signOutNow()} />;
  }

  const can = (screen: ScreenId): boolean => canOpen(profile?.role, screen);
  const shownView: View = can(view as ScreenId) ? view : 'inicio';

  return (
    <div className="app-layout">
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <button className="nav-close" type="button" aria-label="Cerrar menú" onClick={() => setNavOpen(false)}><X size={20} /></button>
        <div className="brand-lockup"><span className="brand-mark">N</span><span>Nexora</span></div>
        {editingLocation ? (
          <div className="location-selector" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <input value={locationDraft} maxLength={40} autoFocus aria-label="Nombre de la sede" onChange={(event: React.ChangeEvent<HTMLInputElement>) => setLocationDraft(event.target.value)} onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') void saveLocationName(); }} />
            {locationError && <small role="alert">{locationError}</small>}
            <span style={{ display: 'flex', gap: 6 }}>
              <button className="outline-button" type="button" onClick={() => setEditingLocation(false)}>Cancelar</button>
              <button className="primary-button" type="button" onClick={() => void saveLocationName()}>Guardar</button>
            </span>
          </div>
        ) : isManagerRole ? (
          <button className="location-selector" type="button" title="Cambiar nombre de la sede" onClick={() => { setLocationDraft(locationName); setLocationError(null); setEditingLocation(true); }}><MapPin size={15} /><span>{locationName}</span><ChevronDown size={15} /></button>
        ) : (
          <div className="location-selector"><MapPin size={15} /><span>{locationName}</span></div>
        )}
        <button className={`open-register ${cashShift ? '' : 'closed'}`} type="button" onClick={() => setCashPanelOpen(true)}>
          <span className="status-dot" />
          {cashShift ? 'Caja abierta' : 'Caja cerrada'}
          {cashShift && <span>desde {formatOpenedAt(cashShift.opened_at)}</span>}
        </button>
        <ShiftPill tracking={tracking} isManager={Boolean(profile && MANAGING_ROLES.includes(profile.role))} />

        <nav className="main-nav" aria-label="Navegación principal" onClick={() => setNavOpen(false)}>
          <p className="nav-label">Operación</p>
          {can('inicio') && <NavButton icon={<LayoutDashboard size={17} />} label="Inicio" active={view === 'inicio'} onClick={() => setView('inicio')} />}
          {can('carta') && <NavButton icon={<ReceiptText size={17} />} label="Pedidos" active={false} onClick={() => setView('carta')} />}
          {can('salon') && <NavButton icon={<Utensils size={17} />} label="Salón" active={view === 'salon'} onClick={() => setView('salon')} />}
          {can('caja') && <NavButton icon={<Banknote size={17} />} label="Caja" active={view === 'caja'} onClick={() => setView('caja')} />}
          {can('ventas') && <NavButton icon={<ReceiptText size={17} />} label="Ventas" active={view === 'ventas'} onClick={() => setView('ventas')} />}
          {can('cocina') && <NavButton icon={<Clock3 size={17} />} label="Cocina" badge={kitchenCount} active={view === 'cocina'} onClick={() => setView('cocina')} />}
          {can('carta') && <NavButton icon={<ShoppingBag size={17} />} label="Despacho" active={false} onClick={() => setView('carta')} />}
          {can('salon') && <NavButton icon={<BookOpen size={17} />} label="Reservas" active={false} onClick={() => setView('salon')} />}
          {(can('carta') || can('inventario')) && <p className="nav-label">Catálogo</p>}
          {can('carta') && <NavButton icon={<MenuIcon size={17} />} label="Carta" active={view === 'carta'} onClick={() => setView('carta')} />}
          {can('inventario') && <NavButton icon={<Boxes size={17} />} label="Inventario" active={view === 'inventario'} onClick={() => setView('inventario')} />}
          {(can('marketing') || can('cuentas') || can('lealtad') || can('cupones')) && <p className="nav-label">Relaciones</p>}
          {can('marketing') && <NavButton icon={<Megaphone size={17} />} label="Marketing" active={view === 'marketing'} onClick={() => setView('marketing')} />}
          {can('lealtad') && <NavButton icon={<Coffee size={17} />} label="Tarjeta de lealtad" active={view === 'lealtad'} onClick={() => setView('lealtad')} />}
          {can('cupones') && <NavButton icon={<Ticket size={17} />} label="Cupones de descuento" active={view === 'cupones'} onClick={() => setView('cupones')} />}
          {can('cuentas') && <NavButton icon={<WalletCards size={17} />} label="Cuentas por cobrar" badge={creditPendingCount > 0 ? String(creditPendingCount) : undefined} active={view === 'cuentas'} onClick={() => setView('cuentas')} />}
          <p className="nav-label">Administración</p>
          {can('equipo') && <NavButton icon={<Users size={17} />} label="Equipo" active={view === 'equipo'} onClick={() => setView('equipo')} />}
          {can('comidas') && <NavButton icon={<Utensils size={17} />} label="Comida del equipo" active={view === 'comidas'} onClick={() => setView('comidas')} />}
          {can('horas') && <NavButton icon={<Clock3 size={17} />} label="Horas" active={view === 'horas'} onClick={() => setView('horas')} />}
          {can('gastos') && <NavButton icon={<WalletCards size={17} />} label="Compras y gastos" active={view === 'gastos'} onClick={() => setView('gastos')} />}
          {can('solicitudes') && <NavButton icon={<WalletCards size={17} />} label="Solicitudes de gasto" active={view === 'solicitudes'} onClick={() => setView('solicitudes')} />}
          {can('reportes') && <NavButton icon={<BarChart3 size={17} />} label="Reportes" active={view === 'reportes'} onClick={() => setView('reportes')} />}
          {can('mesas') && <NavButton icon={<Table2 size={17} />} label="Mesas y cuentas" active={view === 'mesas'} onClick={() => setView('mesas')} />}
          {can('horario') && <NavButton icon={<BarChart3 size={17} />} label="Ventas por hora" active={view === 'horario'} onClick={() => setView('horario')} />}
          {can('costos') && <NavButton icon={<Banknote size={17} />} label="Costos por producto" active={view === 'costos'} onClick={() => setView('costos')} />}
          <NavButton icon={<Users size={17} />} label="Mi perfil" active={view === 'perfil'} onClick={() => setView('perfil')} />
        </nav>

        <button className="profile" type="button" onClick={() => { setView('perfil'); setNavOpen(false); }}><span className="avatar">{(profile?.display_name?.slice(0, 2) ?? session?.user.email?.slice(0, 2) ?? 'NX').toUpperCase()}</span><div><strong>{profile?.display_name ?? session?.user.email ?? 'Usuario Nexora'}</strong><small>{roleLabels[profile?.role ?? 'owner'] ?? 'Propietario'} · Ver perfil</small></div><LogOut size={15} /></button>
      </aside>

      {profile?.role === 'operator' && cashChecked && !cashShift && !cashPanelOpen && online && <CashShiftPanel shift={null} mandatory onChanged={refreshCashShift} onClose={() => undefined} onSignOut={() => void signOutNow()} />}
      {cashPanelOpen && <CashShiftPanel shift={cashShift} onChanged={refreshCashShift} onClose={() => setCashPanelOpen(false)} readOnly={cashViewOnly(profile?.role)} canCredit={profile?.role !== 'operator'} />}

      <main className="main-content">
        <header className="topbar">
          <button className="nav-toggle" type="button" aria-label="Abrir menú" onClick={() => setNavOpen(true)}><MenuIcon size={22} /></button>
          <div className="mobile-brand"><span className="brand-mark">N</span>Nexora</div>
          <div className="breadcrumb"><span>{locationName}</span><span>/</span><strong>{view === 'inicio' ? 'Inicio' : view === 'salon' ? 'Salón' : view === 'caja' ? 'Caja' : view === 'cocina' ? 'Cocina' : view === 'inventario' ? 'Inventario' : view === 'perfil' ? 'Mi perfil' : view === 'equipo' ? 'Equipo' : view === 'horas' ? 'Horas' : view === 'ventas' ? 'Ventas' : view === 'gastos' ? 'Compras y gastos' : view === 'solicitudes' ? 'Solicitudes de gasto' : view === 'reportes' ? 'Reportes' : view === 'costos' ? 'Costos por producto' : view === 'horario' ? 'Ventas por hora' : view === 'mesas' ? 'Mesas y cuentas' : view === 'marketing' ? 'Marketing' : view === 'abiertos' ? 'Pedidos abiertos' : view === 'cuentas' ? 'Cuentas por cobrar' : view === 'lealtad' ? 'Tarjeta de lealtad' : view === 'cupones' ? 'Cupones de descuento' : view === 'comidas' ? 'Comida del equipo' : 'Carta y pedidos'}</strong></div>
          <div className="topbar-actions"><button className="icon-button" type="button" aria-label="Notificaciones"><Bell size={18} /></button><span className="language">ES</span><span className="avatar">{(profile?.display_name?.slice(0, 2) ?? 'MA').toUpperCase()}</span></div>
        </header>

        {shownView === 'inicio' && <Dashboard profile={profile} onNavigate={(nextView: View) => setView(nextView)} />}
        {shownView === 'salon' && <SalonView canChargeToCustomer={Boolean(profile && ['owner', 'manager', 'cashier', 'waiter'].includes(profile.role))} isManager={Boolean(profile && MANAGING_ROLES.includes(profile.role))} />}
        {shownView === 'caja' && <CashierOrders isManager={isManagerRole} readOnly={cashViewOnly(profile?.role)} />}
        {shownView === 'lealtad' && <LoyaltyView />}
        {shownView === 'cupones' && <CouponsView />}
        {shownView === 'comidas' && profile && MANAGING_ROLES.includes(profile.role) && <StaffMealsView />}
        {shownView === 'cocina' && <KitchenBoard readOnly={kitchenViewOnly(profile?.role)} />}
        {shownView === 'inventario' && <InventoryView onImport={() => setImportOpen(true)} canManage={Boolean(profile && MANAGING_ROLES.includes(profile.role))} isKitchen={profile?.role === 'kitchen'} canSeeAlerts={Boolean(profile && (MANAGING_ROLES.includes(profile.role) || profile.role === 'kitchen' || profile.role === 'inventory'))} />}
        {importOpen && <InventoryImportDialog onClose={() => setImportOpen(false)} onImported={() => { setImportOpen(false); setView('inventario'); }} />}
        {menuPdfOpen && <MenuPdfView products={products} onClose={() => setMenuPdfOpen(false)} />}
        {editingProduct && profile && MANAGING_ROLES.includes(profile.role) && <ProductEditDialog product={editingProduct} onClose={() => setEditingProduct(null)} onSaved={() => void loadCatalog()} />}
        {productFormOpen && profile && MANAGING_ROLES.includes(profile.role) && <ProductFormDialog onClose={() => setProductFormOpen(false)} onSaved={() => void loadCatalog()} />}
        {combosOpen && profile && MANAGING_ROLES.includes(profile.role) && <CombosDialog openComboId={comboToEdit} onClose={() => { setCombosOpen(false); setComboToEdit(null); }} onChanged={() => void loadCatalog()} />}
        {menuImportOpen && profile && MANAGING_ROLES.includes(profile.role) && <MenuImportExportDialog onClose={() => setMenuImportOpen(false)} onImported={() => void loadCatalog()} />}
        {shownView === 'equipo' && session && profile && MANAGING_ROLES.includes(profile.role) && <TeamView currentUserId={session.user.id} callerRole={profile.role} />}
        {shownView === 'horas' && profile && MANAGING_ROLES.includes(profile.role) && <HoursView tracking={tracking} />}
        {shownView === 'ventas' && profile && MANAGING_ROLES.includes(profile.role) && <SalesView />}
        {shownView === 'solicitudes' && profile && (MANAGING_ROLES.includes(profile.role) || profile.role === 'operator') && <ExpenseRequestsView canApprove={MANAGING_ROLES.includes(profile.role)} />}
        {shownView === 'gastos' && profile && MANAGING_ROLES.includes(profile.role) && <PurchasesExpensesView />}
        {shownView === 'horario' && profile && MANAGING_ROLES.includes(profile.role) && <HourlyView />}
        {shownView === 'mesas' && profile && MANAGING_ROLES.includes(profile.role) && <AdminAccountsView />}
        {shownView === 'costos' && profile?.role === 'owner' && <CostsView />}
        {shownView === 'reportes' && profile && MANAGING_ROLES.includes(profile.role) && <ReportsView onOpenSales={() => setView('ventas')} />}
        {shownView === 'cuentas' && profile && MANAGING_ROLES.includes(profile.role) && <CreditView />}
        {shownView === 'abiertos' && <OpenOrdersView canManage={Boolean(profile && MANAGING_ROLES.includes(profile.role))} onOpenCaja={() => setView('caja')} onOpenKitchen={() => setView('cocina')} onOpenSalon={() => setView('salon')} onChanged={() => void 0} />}
        {shownView === 'marketing' && profile && (MANAGING_ROLES.includes(profile.role) || profile.role === 'marketing') && <MarketingView canApprove={MANAGING_ROLES.includes(profile.role)} />}
        {shownView === 'perfil' && <ProfileScreen profile={profile} session={session} onProfileUpdated={setProfile} onSignOut={signOutNow} />}
        <OfflineStatusBar online={online} sales={offlineSales.sales} syncing={offlineSales.syncing} onSync={() => void offlineSales.syncNow()} onDiscard={(clientId: string) => { removeSale(clientId); offlineSales.refresh(); }} />
        {dataError && <div className="data-notice" role="alert">{dataError}</div>}
        {shownView === 'carta' && <MenuOrders products={products} options={productOptions} cart={cart} cartCount={cartCount} cartTotal={cartTotal} category={category} filteredProducts={filteredProducts} orderMessage={orderMessage} onCategoryChange={setCategory} onSearchChange={setSearch} onUpdateCart={updateCart} staffCustomer onSubmitOrder={(charge?: CartCharge, couponCode?: string | null, customer?: CustomerInput) => void submitOrder(cart, customer?.name || null, customer?.phone ?? null, charge, couponCode ?? null, customer ? customer.consent : null)} chargeOptions={cartChargeOptions} onImportMenu={profile && MANAGING_ROLES.includes(profile.role) ? () => setMenuImportOpen(true) : undefined} onMenuPdf={profile && (MANAGING_ROLES.includes(profile.role) || profile.role === 'marketing') ? () => setMenuPdfOpen(true) : undefined} onAddProduct={profile && MANAGING_ROLES.includes(profile.role) ? () => setProductFormOpen(true) : undefined} onEditProduct={profile && MANAGING_ROLES.includes(profile.role) ? (product: Product) => { if (product.category === 'Combos') { setComboToEdit(product.id); setCombosOpen(true); } else setEditingProduct(product); } : undefined} onManageCombos={profile && MANAGING_ROLES.includes(profile.role) ? () => { setComboToEdit(null); setCombosOpen(true); } : undefined} offlineSale={!online ? submitOfflineSale : undefined} />}
      </main>
    </div>
  );
}

type NavButtonProps = { icon: React.ReactNode; label: string; badge?: string; active: boolean; onClick: () => void };

function NavButton({ icon, label, badge, active, onClick }: NavButtonProps) {
  return <button className={`nav-button ${active ? 'active' : ''}`} onClick={onClick} type="button">{icon}<span>{label}</span>{badge && <b>{badge}</b>}</button>;
}

type DashboardProps = { profile: UserProfile | null; onNavigate: (view: View) => void };

const cop = (value: number): string => formatCurrency(value);

function Dashboard({ profile, onNavigate }: DashboardProps) {
  const displayName = profile?.display_name ?? 'Usuario';
  const canSeeSales = canSeeMoneyFigures(profile?.role);
  const { data, loaded, reload } = useDashboardData();
  const [stale, setStale] = useState<{ name: string }[]>([]);
  useEffect(() => {
    if (!canSeeSales) return;
    void fetchInsights().then(async (smart) => {
      if (!smart.error) { setStale(smart.data.filter((row) => row.level === 'alert').map((row) => ({ name: row.name }))); return; }
      const simple = await fetchFreshness();
      setStale(simple.rows.filter((row: FreshnessRow) => row.level === 'alert').map((row: FreshnessRow) => ({ name: row.name })));
    });
  }, [canSeeSales]);
  const today = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const maxDay = Math.max(1, ...(data?.days.map((day: { total: number }) => day.total) ?? [0]));
  const points = (data?.days ?? []).map((day: { total: number }, index: number) => `${35 + index * 107.5},${200 - (day.total / maxDay) * 170}`);
  const line = points.length > 0 ? `M${points.join(' L')}` : '';
  const area = points.length > 0 ? `${line} L680,220 L35,220 Z` : '';
  const methodTotal = (data?.byMethod ?? []).reduce((sum: number, row: { total: number }) => sum + row.total, 0);
  const paymentColors = ['coral', 'dark', 'lime', 'slate', 'light'];
  const ticket = data && data.paymentsToday > 0 ? Math.round(data.salesToday / data.paymentsToday) : 0;
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><p className="eyebrow">{today}</p><h1>{greetingForHour()}, {displayName}</h1><p className="muted">Esto es lo que está pasando en tu restaurante hoy.</p></div><button className="outline-button" type="button" onClick={reload}><BarChart3 size={16} /> Actualizar</button></div>
      {loaded && !data && <div className="data-notice" role="alert">No pudimos cargar las cifras del día. Revisa la conexión e inténtalo de nuevo.</div>}
      {canSeeSales && <section className="metric-grid">
         <Metric onClick={canSeeSales ? () => onNavigate('ventas') : undefined} label="Ventas hoy" value={cop(data?.salesToday ?? 0)} detail={data && data.paymentsToday > 0 ? `${data.paymentsToday} pagos · ticket ${cop(ticket)}` : 'Aún no hay ventas hoy'} trend="Hoy" />
         <Metric onClick={canSeeSales ? () => onNavigate('ventas') : undefined} label="Ventas del mes" value={cop(data?.salesMonth ?? 0)} detail="Pagos recibidos este mes" trend="Mes" />
        <Metric onClick={() => onNavigate('abiertos')} label="Pendiente por cobrar" value={cop(data?.pendingToCollect ?? 0)} detail={data && data.pendingToCollect > 0 ? `${data.pendingCount} ${data.pendingCount === 1 ? 'pedido sin pagar' : 'pedidos sin pagar'} · toca para ver` : 'Al día · nada sin cobrar'} trend={data && data.pendingToCollect > 0 ? 'Por cobrar' : 'Al día'} positive={!data || data.pendingToCollect === 0} />
        <Metric onClick={() => onNavigate('abiertos')} label="Pedidos abiertos" value={String(data?.openOrders ?? 0)} detail={data && data.openOrders > 0 ? 'Toca para ver cuáles son' : 'Ninguno en curso'} trend="Ahora" />
      </section>}
      {canSeeSales && <section className="dashboard-grid">
        <div className="panel chart-panel"><div className="panel-heading"><div><h2>Ventas últimos 7 días</h2><p className="muted">{data && data.days.some((day: { total: number }) => day.total > 0) ? 'Pagos recibidos por día' : 'Todavía no hay ventas en los últimos 7 días'}</p></div></div><div className="chart"><div className="chart-y">{data && data.days.some((day: { total: number }) => day.total > 0) ? <><span>{cop(maxDay)}</span><span>{cop(Math.round(maxDay * 2 / 3))}</span><span>{cop(Math.round(maxDay / 3))}</span><span>0</span></> : <><span /><span /><span /><span>0</span></>}</div><svg viewBox="0 0 700 220" role="img" aria-label="Ventas de los últimos siete días"><defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#f0b4a5" stopOpacity=".45" /><stop offset="100%" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>{area && <path d={area} fill="url(#chart-fill)" />}{line && <path d={line} fill="none" stroke="#d9593b" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}</svg></div><div className="chart-days">{(data?.days ?? []).map((day: { label: string }) => <span key={day.label}>{day.label}</span>)}</div></div>
        <div className="panel payments-panel"><div className="panel-heading"><div><h2>Cómo te pagaron hoy</h2><p className="muted">Por medio de pago</p></div><WalletCards size={17} color="#9ba8a1" /></div>{(data?.byMethod ?? []).length === 0 ? <p className="muted">Todavía no hay pagos hoy.</p> : (data?.byMethod ?? []).map((row: { method: string; total: number }, index: number) => <PaymentRow key={row.method} label={methodLabels[row.method] ?? row.method} value={cop(row.total)} percentage={`${Math.round((row.total / methodTotal) * 100)}%`} color={paymentColors[index % paymentColors.length]} />)}</div>
      </section>}
      {stale.length > 0 && (
        <div className="auth-feedback error" role="alert" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <span><strong>{stale.length} {stale.length === 1 ? 'insumo se está apichando' : 'insumos se están apichando'}:</strong> {stale.slice(0, 4).map((row: { name: string }) => row.name).join(', ')}{stale.length > 4 ? '…' : ''}. Haz promoción o úsalos ya.</span>
          <button className="outline-button" type="button" onClick={() => onNavigate('inventario')}>Ver en Inventario &gt; Asistente</button>
        </div>
      )}
      <div className="section-title"><h2>Ahora mismo</h2><span>{loaded ? 'Actualizado al abrir esta pantalla' : 'Cargando…'}</span></div>
      <section className="quick-grid">
        {canOpen(profile?.role, 'abiertos') && <QuickCard icon={<ShoppingBag size={17} />} label="Pedidos abiertos" value={String(data?.openOrders ?? 0)} action="Ver detalle" onClick={() => onNavigate('abiertos')} />}
        {canOpen(profile?.role, 'salon') && <QuickCard icon={<Utensils size={17} />} label="Mesas ocupadas" value={`${data?.occupiedTables ?? 0} / ${data?.totalTables ?? 0}`} action="Ir a mesas" onClick={() => onNavigate('salon')} />}
        {canOpen(profile?.role, 'cocina') && <QuickCard icon={<Clock3 size={17} />} label="Tickets en cocina" value={String(data?.openOrders ?? 0)} action="Ver cocina" onClick={() => onNavigate('cocina')} />}
        {canOpen(profile?.role, 'inventario') && <QuickCard icon={<Boxes size={17} />} label="Insumos en alerta" value={String(data?.lowStock ?? 0)} action="Ver inventario" onClick={() => onNavigate('inventario')} />}
      </section>
    </div>
  );
}

function Metric({ label, value, detail, trend, positive = false, onClick }: { label: string; value: string; detail: string; trend: string; positive?: boolean; onClick?: () => void }) {
  return <article className="metric-card" onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} style={onClick ? { cursor: 'pointer' } : undefined} title={onClick ? 'Ver el detalle' : undefined}><div className="metric-top"><span>{label}</span><ArrowUpRight size={16} /></div><strong>{value}</strong><div className="metric-bottom"><span>{detail}</span><em className={positive ? 'positive' : ''}>{trend}</em></div></article>;
}

function PaymentRow({ label, value, percentage, color }: { label: string; value: string; percentage: string; color: string }) {
  return <div className="payment-row"><div><span>{label}</span><strong>{value} <small>· {percentage}</small></strong></div><div className={`payment-bar ${color}`}><span style={{ width: percentage }} /></div></div>;
}

function QuickCard({ icon, label, value, action, onClick }: { icon: React.ReactNode; label: string; value: string; action: string; onClick: () => void }) {
  return <article className="quick-card"><div className="quick-card-top"><span>{icon}</span><ShoppingBag size={15} /></div><p>{label}</p><strong>{value}</strong><button className="text-button" type="button" onClick={onClick}>{action} <ArrowUpRight size={14} /></button></article>;
}

type CartCharge = { kind: 'caja' } | { kind: 'credit'; customerId: string; note: string } | { kind: 'now'; method: 'cash' | 'card' | 'bre_b'; reference: string };
type ChargeOptions = { customers: CreditCustomerBasic[]; canCredit: boolean; canPayNow: boolean };
type MenuOrdersProps = { products: Product[]; options: ProductOptionMap; cart: Record<string, number>; cartCount: number; cartTotal: number; category: string; filteredProducts: Product[]; orderMessage: string | null; onCategoryChange: (category: string) => void; onSearchChange: (value: string) => void; onUpdateCart: (productId: string, change: number) => void; onSubmitOrder: (charge?: CartCharge, couponCode?: string | null, customer?: CustomerInput) => void; staffCustomer?: boolean; chargeOptions?: ChargeOptions; onImportMenu?: () => void; onManageCombos?: () => void; onAddProduct?: () => void; onEditProduct?: (product: Product) => void; onMenuPdf?: () => void; offlineSale?: (method: OfflineMethod) => void };

function MenuOrders({ products, options, cart, cartCount, cartTotal, category, filteredProducts, orderMessage, onCategoryChange, onSearchChange, onUpdateCart, onSubmitOrder, chargeOptions, onImportMenu, onManageCombos, onAddProduct, onEditProduct, onMenuPdf, offlineSale, staffCustomer = false }: MenuOrdersProps) {
  const [customer, setCustomer] = useState<CustomerInput>(emptyCustomer);
  useEffect(() => { if (cartCount === 0) setCustomer(emptyCustomer); }, [cartCount]);
  const [chargeKind, setChargeKind] = useState<'caja' | 'credit' | 'now'>('caja');
  const [creditCustomerId, setCreditCustomerId] = useState('');
  const [creditNote, setCreditNote] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'bre_b'>('cash');
  const [payReference, setPayReference] = useState('');
  const [chargeError, setChargeError] = useState<string | null>(null);
  const [coupon, setCoupon] = useState<{ code: string; discount: number } | null>(null);
  // El descuento depende del valor del carrito: se revisa de nuevo si cambia, y se limpia si el carrito queda vacío.
  useEffect(() => {
    if (!coupon) return;
    if (cartCount === 0) { setCoupon(null); return; }
    let cancelled = false;
    void previewCoupon(coupon.code, cartTotal).then((result) => {
      if (cancelled) return;
      if (result.preview) setCoupon((current) => (current ? { code: current.code, discount: result.preview?.discount_cop ?? 0 } : current));
      else { setCoupon(null); setChargeError(`El cupón ya no aplica: ${result.error ?? ''}`); }
    });
    return () => { cancelled = true; };
  }, [cartTotal, cartCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyPreview = async (code: string): Promise<string | null> => {
    const result = await previewCoupon(code, cartTotal);
    if (!result.preview) return result.error;
    setChargeError(null);
    setCoupon({ code: result.preview.code, discount: result.preview.discount_cop });
    return null;
  };
  const submitWithCharge = (): void => {
    const couponCode = coupon?.code ?? null;
    const typedPhone = staffCustomer && customer.phone.trim() !== '';
    if (typedPhone && !isValidPhone(customer.phone)) { setChargeError('El WhatsApp del cliente está incompleto: escribe los 10 números o bórralo.'); return; }
    const customerData: CustomerInput | undefined = typedPhone ? { name: customer.name.trim(), phone: phoneDigits(customer.phone), consent: customer.consent } : undefined;
    if (!chargeOptions || chargeKind === 'caja') { onSubmitOrder(undefined, couponCode, customerData); return; }
    if (chargeKind === 'credit') {
      if (!creditCustomerId) { setChargeError('Escoge la cuenta a la que se carga este pedido.'); return; }
      setChargeError(null); onSubmitOrder({ kind: 'credit', customerId: creditCustomerId, note: creditNote.trim() }, couponCode, customerData);
    } else { setChargeError(null); onSubmitOrder({ kind: 'now', method: payMethod, reference: payReference.trim() }, couponCode, customerData); }
  };
  const [picking, setPicking] = useState<Product | null>(null);
  const updateProduct = (productId: string, change: number): void => {
    if (change > 0 && options[productId]) {
      const product = products.find((item: Product) => item.id === productId);
      if (product) setPicking(product);
      return;
    }
    if (change < 0 && options[productId]) {
      const lastKey = Object.keys(cart).filter((key: string) => parseCartKey(key).productId === productId).pop();
      if (lastKey) onUpdateCart(lastKey, change);
      return;
    }
    onUpdateCart(productId, change);
  };
  return <div className="page-wrap">{picking && options[picking.id] && <OptionPickerDialog productName={picking.name} option={options[picking.id]} onClose={() => setPicking(null)} onConfirm={(choiceIds: string[]) => { onUpdateCart(cartKey(picking.id, choiceIds), 1); setPicking(null); }} />}<div className="page-heading"><div><p className="eyebrow">Catálogo · Operación</p><h1>Carta y pedidos</h1><p className="muted">Elige productos visualmente y arma una nueva cuenta.</p></div><div className="page-heading-actions">{onMenuPdf && <button className="outline-button" type="button" onClick={onMenuPdf}><Download size={16} /> Menú en PDF</button>}{onAddProduct && <button className="outline-button" type="button" onClick={onAddProduct}><Plus size={16} /> Nuevo producto</button>}{onManageCombos && <button className="outline-button" type="button" onClick={onManageCombos}><Layers size={16} /> Combos</button>}{onImportMenu && <button className="outline-button" type="button" onClick={onImportMenu}><Upload size={16} /> Importar o gestionar menú</button>}<div className="order-summary"><ShoppingBag size={18} /><strong>{cartCount}</strong><span>{formatCurrency(cartTotal)}</span></div></div></div><div className="menu-toolbar"><div className="category-tabs">{['Todos', ...Array.from(new Set(products.map((product: Product) => product.category)))].map((item: string) => <button key={item} className={category === item ? 'selected' : ''} onClick={() => onCategoryChange(item)} type="button">{item}</button>)}</div><label className="search-field"><Search size={16} /><input aria-label="Buscar en la carta" onChange={(event: React.ChangeEvent<HTMLInputElement>) => onSearchChange(event.target.value)} placeholder="Buscar producto" /></label></div><div className="menu-layout"><section className="product-grid">{products.length === 0 && <p className="muted">La carta no tiene productos activos todavía. Si ya importaste el menú, recarga la página; si sigue vacía, revisa la tabla de productos en la base de datos.</p>}{filteredProducts.map((product: Product) => <ProductCard key={product.id} product={product} quantity={cartQuantityOfProduct(cart, product.id)} onUpdate={updateProduct} onEdit={onEditProduct} />)}</section><aside className="order-card"><div className="order-card-heading"><div><p className="eyebrow">Nueva cuenta</p><h2>Pedido actual</h2></div><button className="icon-button" type="button" aria-label="Cerrar pedido"><X size={17} /></button></div>{cartCount === 0 ? <div className="empty-order"><ShoppingBag size={28} /><strong>Tu pedido está vacío</strong><span>Agrega productos de la carta para comenzar.</span></div> : <><div className="order-lines">{Object.entries(cart).map(([key, quantity]: [string, number]) => { const { productId, choiceIds } = parseCartKey(key); const product = products.find((item: Product) => item.id === productId); if (!product) return null; const detail = choiceNames(options[productId], choiceIds); return <div className="order-line" key={key}><div><strong>{product.name}</strong>{detail && <span>{detail}</span>}<span>{formatCurrency(product.price)} c/u</span></div><div className="quantity-control"><button onClick={() => onUpdateCart(key, -1)} type="button"><Minus size={13} /></button><b>{quantity}</b><button onClick={() => onUpdateCart(key, 1)} type="button"><Plus size={13} /></button></div></div>; })}</div>{!offlineSale && <CouponField applied={coupon} onApply={applyPreview} onRemove={async () => { setCoupon(null); return null; }} />}{staffCustomer && !offlineSale && <CustomerFields value={customer} onChange={setCustomer} />}{coupon && !offlineSale && <div className="order-total account-discount"><span>Subtotal</span><strong>{formatCurrency(cartTotal)}</strong></div>}<div className="order-total"><span>Total</span><strong>{formatCurrency(coupon && !offlineSale ? cartTotal - coupon.discount : cartTotal)}</strong></div>{offlineSale ? <div className="offline-sale-actions"><button className="primary-button full-width" onClick={() => offlineSale('cash')} type="button">Cobrar en efectivo (sin internet)</button><button className="outline-button full-width" onClick={() => offlineSale('card')} type="button">Cobrar con tarjeta (sin internet)</button><small>Sin internet la venta se guarda en este equipo y sube sola después. Bre-B necesita internet para confirmar la referencia.</small></div> : <>{chargeOptions && <div className="order-charge"><label>¿Cómo se cobra?<select value={chargeKind} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => { setChargeKind(event.target.value as 'caja' | 'credit' | 'now'); setChargeError(null); }}><option value="caja">Pasa a Caja (se cobra allá)</option>{chargeOptions.canPayNow && <option value="now">Cobrar ahora</option>}{chargeOptions.canCredit && <option value="credit">A cuenta por cobrar (cliente, socio o propietario)</option>}</select></label>{chargeKind === 'now' && <><label>Forma de pago<select value={payMethod} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setPayMethod(event.target.value as 'cash' | 'card' | 'bre_b')}><option value="cash">Efectivo</option><option value="card">Tarjeta</option><option value="bre_b">Bre-B</option></select></label>{payMethod === 'bre_b' && <label>Referencia Bre-B<input value={payReference} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPayReference(event.target.value)} placeholder="Número de referencia" /></label>}</>}{chargeKind === 'credit' && <><label>Cuenta<select value={creditCustomerId} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setCreditCustomerId(event.target.value)}><option value="">Escoge la cuenta</option>{chargeOptions.customers.map((c: CreditCustomerBasic) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}</select></label><label>Nota <span>(opcional)</span><input value={creditNote} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setCreditNote(event.target.value)} placeholder="Ej: consumo de la familia" /></label><small>Se envía a cocina y queda cargado a esa cuenta. Si no eres propietario o gerente, un propietario lo autoriza en Cuentas por cobrar.</small></>}{chargeError && <p className="order-charge-error" role="alert">{chargeError}</p>}</div>}<button className="primary-button full-width" onClick={submitWithCharge} type="button">{!chargeOptions || chargeKind === 'caja' ? 'Continuar pedido' : chargeKind === 'credit' ? 'Enviar y cargar a la cuenta' : 'Enviar y cobrar'} <ArrowUpRight size={16} /></button></>}{orderMessage && <p className="order-message" role="status">{orderMessage}</p>}</>}</aside></div></div>;
}

function ProductCard({ product, quantity, onUpdate, onEdit }: { product: Product; quantity: number; onUpdate: (productId: string, change: number) => void; onEdit?: (product: Product) => void }) {
  const soldOut = product.servings === 0;
  const reachedStockLimit = product.servings !== null && quantity >= product.servings;
  return <article className={`product-card ${soldOut ? 'sold-out' : ''}`}><img src={product.image} alt={product.name} /><div className="product-info"><div><span className="product-category">{product.category}</span><h3>{product.name}</h3><p>{product.description}</p>{onEdit && <button className="outline-button" type="button" style={{ marginTop: 6 }} onClick={() => onEdit(product)}>Editar</button>}</div><div className="product-bottom"><strong>{formatCurrency(product.price)}</strong>{soldOut ? <span className="sold-out-badge">Agotado</span> : quantity === 0 ? <button className="add-button" onClick={() => onUpdate(product.id, 1)} type="button"><Plus size={16} /> Agregar</button> : <div className="quantity-control"><button onClick={() => onUpdate(product.id, -1)} type="button"><Minus size={14} /></button><b>{quantity}</b><button onClick={() => onUpdate(product.id, 1)} type="button" disabled={reachedStockLimit} aria-label="Agregar uno más"><Plus size={14} /></button></div>}</div></div></article>;
}

function GuestExperience({ products, options, onSubmitOrder }: { products: Product[]; options: ProductOptionMap; onSubmitOrder: (orderCart: Record<string, number>, guestName: string, guestPhone: string, promoConsent?: boolean) => Promise<OrderSubmitResult> }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [category, setCategory] = useState('Todos');
  const [search, setSearch] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestConsent, setGuestConsent] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const cartCount = Object.values(cart).reduce((total: number, quantity: number) => total + quantity, 0);
  const cartTotal = Object.entries(cart).reduce((total: number, [key, quantity]: [string, number]) => total + (products.find((product: Product) => product.id === parseCartKey(key).productId)?.price ?? 0) * quantity, 0);
  const filteredProducts = useMemo(() => products.filter((product: Product) => (category === 'Todos' || product.category === category) && product.name.toLowerCase().includes(search.toLowerCase())), [category, products, search]);
  const updateCart = (productId: string, change: number): void => setCart((current: Record<string, number>) => { const nextQuantity = (current[productId] ?? 0) + change; if (nextQuantity <= 0) { const next = { ...current }; delete next[productId]; return next; } return { ...current, [productId]: nextQuantity }; });
  const placeGuestOrder = async (): Promise<void> => {
    if (!guestName.trim()) {
      setMessage({ tone: 'error', text: 'Escribe tu nombre en los datos del pedido para confirmarlo.' });
      return;
    }
    setMessage(null);
    const result = await onSubmitOrder(cart, guestName.trim(), guestPhone.trim(), guestConsent && isValidPhone(guestPhone));
    if (result.ok) {
      setCart({});
      setMessage({ tone: 'success', text: `Pedido #${result.orderNumber} enviado. Paga en caja para que cocina lo prepare.` });
      return;
    }
    setMessage({ tone: 'error', text: result.message });
  };
  return <main className="guest-shell"><header className="guest-header"><div className="brand-lockup"><span className="brand-mark">T</span><span>El Taita</span></div><span>Menú del restaurante</span></header><div className="guest-content"><div className="guest-intro"><p className="eyebrow">Cliente invitado</p><h1>Elige lo que quieres disfrutar</h1><p className="muted">No necesitas crear una cuenta. Solo te pediremos unos datos al confirmar.</p></div><MenuOrders products={products} options={productOptions} cart={cart} cartCount={cartCount} cartTotal={cartTotal} category={category} filteredProducts={filteredProducts} orderMessage={null} onCategoryChange={setCategory} onSearchChange={setSearch} onUpdateCart={updateCart} onSubmitOrder={placeGuestOrder} /></div><div className="guest-checkout"><label>Nombre<input value={guestName} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setGuestName(event.target.value)} placeholder="Tu nombre" /></label><label>WhatsApp <span>(opcional, para tu tarjeta de lealtad)</span><input value={guestPhone} inputMode="tel" onChange={(event: React.ChangeEvent<HTMLInputElement>) => setGuestPhone(event.target.value)} placeholder="300 000 0000" /></label>{isValidPhone(guestPhone) && <label className="guest-consent"><input type="checkbox" checked={guestConsent} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setGuestConsent(event.target.checked)} /> Quiero recibir promociones por WhatsApp. Cada 10 pedidos te ganas un café.</label>}<p className="guest-payment-note">Confirmas tu pedido y pagas en caja con efectivo, tarjeta o Bre-B. La cocina lo prepara cuando el pago queda aprobado.</p>{message && <p className={`guest-message ${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}</div></main>;
}

const LOGIN_DENIED_KEY = 'nexora.login-denied';
const DEVICE_DENIED_TEXT = 'Este equipo no está autorizado para el personal. Pídele al propietario o a un gerente que lo autorice en Horas → Equipos autorizados, o entra desde el equipo del restaurante.';

function readLoginDenied(): string | null {
  try {
    const text = sessionStorage.getItem(LOGIN_DENIED_KEY);
    if (text) sessionStorage.removeItem(LOGIN_DENIED_KEY);
    return text;
  } catch { return null; }
}

function AuthScreen({ onGuestAccess, onForgotPassword }: { onGuestAccess: () => void; onForgotPassword: () => void }) {
  const [isSignUp, setIsSignUp] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => readLoginDenied());

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);

    if (isSignUp) {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { display_name: displayName.trim() } },
      });
      if (signUpError) {
        setError('No pudimos crear la cuenta. Revisa los datos e inténtalo nuevamente.');
      } else if (!data.session) {
        setMessage('La cuenta fue creada. Revisa tu correo si se solicita confirmar la dirección.');
      }
    } else {
      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) {
        setError(/banned/i.test(signInError.message) ? 'Este usuario está desactivado. Habla con el administrador.' : 'El correo o la contraseña no son correctos.');
      } else if (signInData.user) {
        // Personal de operación: solo puede entrar desde un equipo autorizado (propietario y gerente entran desde cualquiera).
        const { data: roleRow } = await supabase.from('nexora_profiles').select('role').eq('id', signInData.user.id).maybeSingle();
        if (roleRow && deviceRequiredFor((roleRow as { role: string }).role)) {
          const check = await checkDevice(getDeviceToken());
          if (check.status === 'none') {
            try { sessionStorage.setItem(LOGIN_DENIED_KEY, DEVICE_DENIED_TEXT); } catch { /* sin almacenamiento */ }
            await supabase.auth.signOut();
            setError(DEVICE_DENIED_TEXT);
          }
        }
      }
    }

    setBusy(false);
  };

  return <main className="auth-shell"><section className="auth-card"><div className="auth-brand"><span className="brand-mark">N</span><strong>Nexora</strong></div><p className="eyebrow">Restaurant OS</p><h1>{isSignUp ? 'Crea tu espacio de trabajo' : 'Bienvenido de nuevo'}</h1><p className="auth-description">{isSignUp ? 'Empieza a organizar la operación de tu restaurante.' : 'Ingresa para continuar con la operación de tu restaurante.'}</p><form onSubmit={(event: React.FormEvent<HTMLFormElement>) => void handleSubmit(event)}>{isSignUp && <label>Nombre<input value={displayName} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDisplayName(event.target.value)} placeholder="Tu nombre" required /></label>}<label>Correo electrónico<input type="email" value={email} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setEmail(event.target.value)} placeholder="tu@restaurante.com" required /></label><label>Contraseña<input type="password" minLength={6} value={password} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPassword(event.target.value)} placeholder="Mínimo 6 caracteres" required /></label>{error && <p className="auth-feedback error" role="alert">{error}</p>}{message && <p className="auth-feedback success" role="status">{message}</p>}<button className="primary-button auth-submit" type="submit" disabled={busy}><LogIn size={16} />{busy ? 'Procesando...' : isSignUp ? 'Crear cuenta' : 'Iniciar sesión'}</button></form><button className="auth-switch" type="button" onClick={() => { setIsSignUp((current: boolean) => !current); setError(null); setMessage(null); }}>{isSignUp ? 'Ya tengo una cuenta' : 'Crear una cuenta'}</button><button className="guest-access" type="button" onClick={onGuestAccess}>Continuar como cliente invitado</button>{!isSignUp && <button className="auth-link" type="button" onClick={onForgotPassword}>¿Olvidaste tu contraseña?</button>}</section></main>;
}

type ProfileScreenProps = { profile: UserProfile | null; session: Session | null; onProfileUpdated: (profile: UserProfile) => void; onSignOut: () => Promise<void> };

function ProfileScreen({ profile, session, onProfileUpdated, onSignOut }: ProfileScreenProps) {
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const role = profile?.role ?? 'owner';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.display_name);
    }
  }, [profile]);

  const handleSave = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('update_nexora_profile', { display_name_input: displayName, role_input: role });
    if (rpcError || !data?.[0]) {
      setError('No pudimos guardar los cambios. Inténtalo de nuevo.');
      setBusy(false);
      return;
    }
    onProfileUpdated({ display_name: data[0].display_name, role: data[0].role });
    setMessage('Perfil actualizado correctamente.');
    setBusy(false);
  };

  const handleSignOut = async (): Promise<void> => {
    await onSignOut();
  };

  return <div className="page-wrap"><div className="page-heading"><div><p className="eyebrow">Administración</p><h1>Mi perfil</h1><p className="muted">Personaliza tu nombre. Tu rol lo asigna un administrador.</p></div></div><div className="profile-screen"><section className="profile-card"><div className="profile-avatar-large">{(displayName?.slice(0, 2) ?? session?.user.email?.slice(0, 2) ?? 'NX').toUpperCase()}</div><div className="profile-info"><strong>{displayName || 'Usuario Nexora'}</strong><span className="profile-role-badge">{roleLabels[role] ?? 'Propietario'}</span><small>{session?.user.email ?? ''}</small></div></section><form className="profile-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void handleSave(event)}><label>Nombre para mostrar<input value={displayName} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDisplayName(event.target.value)} placeholder="Tu nombre" required /></label><p className="muted">Rol en el equipo: <strong>{roleLabels[role] ?? 'Propietario'}</strong></p>{error && <p className="auth-feedback error" role="alert">{error}</p>}{message && <p className="auth-feedback success" role="status">{message}</p>}<button className="primary-button" type="submit" disabled={busy}>{busy ? 'Guardando...' : 'Guardar cambios'}</button></form><div className="profile-form"><strong>Cambiar contraseña</strong>{passwordChanged && <p className="auth-feedback success" role="status">Contraseña actualizada.</p>}<PasswordForm submitLabel="Cambiar contraseña" onDone={() => setPasswordChanged(true)} /></div><button className="auth-switch" type="button" onClick={() => void handleSignOut()}>Cerrar sesión</button></div></div>;
}

export default App;
