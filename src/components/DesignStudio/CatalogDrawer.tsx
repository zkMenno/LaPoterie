import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Crosshair,
  Image as ImageIcon,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { CatalogItem, CeilingMount, MountType } from '../../types';

interface CatalogDrawerProps {
  catalog: CatalogItem[];
  homeId: number;
  placingItem: CatalogItem | null;
  onSelectForClickPlace: (item: CatalogItem | null) => void;
  onQuickPlace: (item: CatalogItem) => void;
  onCreateCustom: (payload: Omit<CatalogItem, 'id' | 'isStarter'>, placeImmediately: boolean) => Promise<void>;
  onClose: () => void;
}

const CATEGORIES = ['All', 'Seating', 'Tables', 'Bedroom', 'Storage', 'Kitchen', 'Decor', 'Lighting', 'Custom'];

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxDim = 512;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function CatalogDrawer({
  catalog,
  homeId,
  placingItem,
  onSelectForClickPlace,
  onQuickPlace,
  onCreateCustom,
  onClose,
}: CatalogDrawerProps) {
  const [tab, setTab] = useState<'library' | 'custom'>('library');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');

  // Custom item form state
  const [name, setName] = useState('');
  const [store, setStore] = useState('');
  const [mountType, setMountType] = useState<MountType>('floor');
  const [ceilingMount, setCeilingMount] = useState<CeilingMount>('pendant');
  const [defaultDropCm, setDefaultDropCm] = useState(90);
  const [widthCm, setWidthCm] = useState(120);
  const [depthCm, setDepthCm] = useState(60);
  const [heightCm, setHeightCm] = useState(80);
  const [priceEur, setPriceEur] = useState(0);
  const [color, setColor] = useState('#c9b8a3');
  const [isPlanar, setIsPlanar] = useState(false);
  const [productUrl, setProductUrl] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.store.toLowerCase().includes(q)
      );
    });
  }, [catalog, search, category]);

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const dataUrl = await compressImageFile(file);
      setImageUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load image');
    }
  };

  const handleCustomSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter an item name');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const shape = isPlanar
        ? mountType === 'wall'
          ? 'frame'
          : 'rug'
        : mountType === 'ceiling'
          ? ceilingMount === 'pendant'
            ? 'pendant'
            : 'flush_light'
          : 'box';

      await onCreateCustom(
        {
          name: name.trim(),
          category: 'Custom',
          store: store.trim(),
          mountType,
          ceilingMount: mountType === 'ceiling' ? ceilingMount : 'flush',
          defaultDropCm: mountType === 'ceiling' && ceilingMount === 'pendant' ? defaultDropCm : 0,
          widthCm,
          depthCm: isPlanar && mountType === 'wall' ? Math.min(depthCm, 6) : depthCm,
          heightCm: isPlanar && mountType === 'floor' ? Math.min(heightCm, 4) : heightCm,
          priceEur,
          color,
          shape,
          isPlanar,
          imageUrl,
          productUrl: productUrl.trim(),
        },
        true
      );
      setName('');
      setStore('');
      setProductUrl('');
      setImageUrl('');
      setTab('library');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create item');
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside className="absolute top-20 lg:top-(--lp-panel-top) left-3 lg:left-[88px] bottom-20 lg:bottom-4 z-20 w-80 max-w-[calc(100vw-1.5rem)] bg-white/95 sm:backdrop-blur-md border border-stone-200/90 shadow-lg rounded-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-stone-200 flex items-center justify-between bg-stone-50/80">
        <div>
          <div className="text-xs font-semibold text-stone-900">House {homeId} Catalog</div>
          <div className="text-[11px] text-stone-500">Click to place or + Drop into room</div>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-lg text-stone-500 hover:bg-stone-200/70 cursor-pointer"
          aria-label="Close catalog"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Tabs */}
      <div className="px-3 pt-2.5 flex gap-1">
        <button
          onClick={() => setTab('library')}
          className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
            tab === 'library' ? 'bg-emerald-700 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
          }`}
        >
          Starter Library ({catalog.length})
        </button>
        <button
          onClick={() => setTab('custom')}
          className={`flex-1 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
            tab === 'custom' ? 'bg-emerald-700 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Custom Item
        </button>
      </div>

      {placingItem && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-900 text-[11px] flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 truncate">
            <Crosshair className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
            Click inside House {homeId} to place <strong>{placingItem.name}</strong>
          </span>
          <button
            onClick={() => onSelectForClickPlace(null)}
            className="text-emerald-700 hover:underline font-medium shrink-0 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {tab === 'library' ? (
        <>
          <div className="px-3 pt-2.5 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sofa, bed, pendant, IKEA…"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-stone-50 border border-stone-200 rounded-lg focus:outline-none focus:border-emerald-600"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer ${
                    category === cat
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {filtered.map((item) => {
              const isPlacing = placingItem?.id === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectForClickPlace(isPlacing ? null : item)}
                  className={`p-2.5 rounded-xl border transition cursor-pointer flex items-center gap-2.5 ${
                    isPlacing
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500'
                      : 'border-stone-200/80 bg-white hover:border-emerald-400 hover:bg-stone-50/70'
                  }`}
                >
                  <div
                    className="w-10 h-10 rounded-lg shrink-0 border border-stone-200 overflow-hidden flex items-center justify-center"
                    style={{ backgroundColor: item.imageUrl ? '#f5f5f4' : item.color }}
                  >
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-[9px] font-semibold uppercase tracking-tight px-1 rounded bg-white/75 text-stone-700">
                        {item.mountType}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-stone-900 truncate">{item.name}</div>
                    <div className="text-[11px] text-stone-500 truncate">
                      {item.widthCm}×{item.depthCm}×{item.heightCm} cm
                      {item.priceEur > 0 ? ` · €${item.priceEur}` : ''}
                    </div>
                    <div className="text-[10px] text-stone-400 flex items-center gap-1.5 mt-0.5">
                      <span>{item.store || item.category}</span>
                      {item.mountType === 'ceiling' && item.ceilingMount === 'pendant' && (
                        <span className="px-1 rounded bg-amber-100 text-amber-800">Pendant</span>
                      )}
                      {item.isPlanar && (
                        <span className="px-1 rounded bg-sky-100 text-sky-800">Planar</span>
                      )}
                      {item.modelUrl && !item.isPlanar && (
                        <span className="px-1 rounded bg-emerald-100 text-emerald-800 font-medium">3D</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickPlace(item);
                    }}
                    className="px-2 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-medium flex items-center gap-0.5 shrink-0 cursor-pointer"
                    title="Drop into living room immediately"
                  >
                    <Plus className="w-3 h-3" />
                    Drop
                  </button>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div className="text-center py-8 text-xs text-stone-400">
                No matching items. Try the Custom Item tab!
              </div>
            )}
          </div>
        </>
      ) : (
        <form onSubmit={handleCustomSubmit} className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {error && (
            <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px]">
              {error}
            </div>
          )}

          <label className="block space-y-1">
            <span className="font-medium text-stone-700">Item Name *</span>
            <input
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Vintage Oak Sideboard"
              className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg focus:outline-none focus:border-emerald-600"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Store / Brand</span>
              <input
                type="text"
                value={store}
                onChange={(e) => setStore(e.target.value)}
                placeholder="IKEA, Leroy Merlin…"
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Price (€)</span>
              <input
                type="number"
                min={0}
                step={1}
                value={priceEur}
                onChange={(e) => setPriceEur(Number(e.target.value))}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Mount Surface</span>
              <select
                value={mountType}
                onChange={(e) => setMountType(e.target.value as MountType)}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg bg-white"
              >
                <option value="floor">Floor</option>
                <option value="wall">Wall</option>
                <option value="ceiling">Ceiling</option>
              </select>
            </label>

            {mountType === 'ceiling' ? (
              <label className="block space-y-1">
                <span className="font-medium text-stone-700">Ceiling Style</span>
                <select
                  value={ceilingMount}
                  onChange={(e) => setCeilingMount(e.target.value as CeilingMount)}
                  className="w-full px-2 py-1.5 border border-stone-200 rounded-lg bg-white"
                >
                  <option value="pendant">Pendant (cord)</option>
                  <option value="flush">Flush (slope)</option>
                </select>
              </label>
            ) : (
              <label className="flex items-center gap-2 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPlanar}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIsPlanar(checked);
                    if (checked && mountType === 'wall') setDepthCm(4);
                    if (checked && mountType === 'floor') setHeightCm(2);
                  }}
                  className="accent-emerald-700"
                />
                <span className="text-stone-700">Planar art / rug</span>
              </label>
            )}
          </div>

          {mountType === 'ceiling' && ceilingMount === 'pendant' && (
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Default Cord Drop (cm)</span>
              <input
                type="number"
                min={10}
                max={350}
                value={defaultDropCm}
                onChange={(e) => setDefaultDropCm(Number(e.target.value))}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
          )}

          <div className="grid grid-cols-3 gap-2">
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">W (cm)</span>
              <input
                type="number"
                min={5}
                max={1000}
                value={widthCm}
                onChange={(e) => setWidthCm(Number(e.target.value))}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">D (cm)</span>
              <input
                type="number"
                min={1}
                max={1000}
                value={depthCm}
                onChange={(e) => setDepthCm(Number(e.target.value))}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">H (cm)</span>
              <input
                type="number"
                min={1}
                max={500}
                value={heightCm}
                onChange={(e) => setHeightCm(Number(e.target.value))}
                className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2 items-center">
            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Color</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-9 h-8 rounded border border-stone-200 cursor-pointer"
                />
                <span className="text-[11px] font-mono text-stone-500">{color}</span>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-stone-700">Photo (optional)</span>
              <label className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-dashed border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-600 cursor-pointer">
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{imageUrl ? 'Replace' : 'Upload'}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoChange} className="hidden" />
              </label>
            </label>
          </div>

          {imageUrl && (
            <div className="relative rounded-lg overflow-hidden border border-stone-200 h-20 bg-stone-100">
              <img src={imageUrl} alt="Preview" className="w-full h-full object-contain" />
              <button
                type="button"
                onClick={() => setImageUrl('')}
                className="absolute top-1 right-1 p-0.5 rounded bg-black/60 text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <label className="block space-y-1">
            <span className="font-medium text-stone-700">Product URL (optional)</span>
            <input
              type="url"
              value={productUrl}
              onChange={(e) => setProductUrl(e.target.value)}
              placeholder="https://www.ikea.com/..."
              className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
          >
            {saving ? 'Creating…' : `Create & Place in House ${homeId}`}
          </button>
        </form>
      )}
    </aside>
  );
}
