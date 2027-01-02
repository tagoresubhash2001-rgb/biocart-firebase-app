import React from 'react';
import { Heart, Minus, Plus, Star } from 'lucide-react';
import { productQuantityLabel } from '../../utils/productText';
import { Product } from '../../types';
import { SafeImage } from './SafeImage';
import { isThemedImage } from '../../utils/imageTheme';
import { linkProps, productPath } from '../../utils/siteUrls';
import { cartLineKey, toCartLine } from '../../utils/productSizes';
import { useApp } from '../../context/AppContext';

interface ProductCardProps {
  product: Product;
  onQuickView: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onBuyNow: (product: Product) => void;
  isWishlisted: boolean;
  onToggleWishlist: (productId: string) => void;
}

/** One product in the shop: picture, name, pack size, price, Add. Small enough for two in a row on a phone. */
export const ProductCard: React.FC<ProductCardProps> = ({ product, onQuickView, onAddToCart, onBuyNow, isWishlisted, onToggleWishlist }) => {
  const { cart, updateCartQuantity } = useApp();
  const off = product.mrp > product.price ? Math.round(((product.mrp - product.price) / product.mrp) * 100) : 0;
  const lineKey = cartLineKey(toCartLine(product, 1));
  const inCart = cart.find((i) => cartLineKey(i) === lineKey)?.quantityInCart || 0;
  const size = productQuantityLabel(product);
  const note = product.badge && !/^(best\s*seller|new(\s*arrival)?)$/i.test(product.badge.trim()) ? product.badge : '';
  const tag = product.isBestSeller ? { text: 'Best seller', flag: 'best-seller', cls: 'bg-amber-100 text-amber-900' }
    : product.isNewArrival ? { text: 'New', flag: 'new-arrival', cls: 'bg-sky-100 text-sky-900' }
    : note ? { text: note, flag: 'badge', cls: 'bg-emerald-100 text-emerald-900' } : null;
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };

  return (
    <article
      onClick={() => onQuickView(product)}
      className="group relative flex flex-col h-full bg-white border border-slate-200 rounded-2xl overflow-hidden cursor-pointer transition-shadow hover:shadow-lg"
      id={`product-card-${product.id}`}
    >
      <div className="relative aspect-square bg-slate-50" id={`img-container-${product.id}`}>
        <SafeImage
          src={product.image}
          fallbackSrc="/assets/products/prod_soil_mix.png"
          alt={product.name}
          className={`w-full h-full object-contain ${isThemedImage(product.image) ? '' : 'p-2'} ${product.inStock ? '' : 'opacity-60'}`}
        />
        {tag && <span data-flag={tag.flag} className={`absolute top-2 left-2 max-w-[65%] truncate px-2 py-0.5 rounded-md text-[11px] font-semibold ${tag.cls}`}>{tag.text}</span>}
        <button
          type="button"
          onClick={stop(() => onToggleWishlist(product.id))}
          className={`absolute top-1.5 right-1.5 w-10 h-10 flex items-center justify-center rounded-full cursor-pointer ${isWishlisted ? 'text-rose-600' : 'text-slate-500 hover:text-rose-600'}`}
          title={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
          aria-pressed={isWishlisted}
          id={`wishlist-btn-${product.id}`}
        >
          <span className="w-8 h-8 rounded-full bg-white/95 shadow-sm flex items-center justify-center"><Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} /></span>
        </button>
      </div>

      <div className="flex-1 flex flex-col p-2.5 sm:p-3" id={`info-${product.id}`}>
        <h4 className="text-[13px] sm:text-sm font-semibold leading-snug text-slate-900 line-clamp-2 min-h-[2.6em]" title={product.name}>
          <a {...linkProps(productPath(product), () => onQuickView(product))}>{product.name}</a>
        </h4>
        <div className="mt-1 flex items-center gap-2 text-xs text-slate-600 min-h-[18px]">
          {size && <span data-testid="product-quantity" className="truncate">{size}</span>}
          {(product.reviewsCount || 0) > 0 && (
            <span className="inline-flex items-center gap-0.5 font-semibold text-slate-800 shrink-0" id={`rating-${product.id}`} aria-label={`${product.rating} out of 5 from ${product.reviewsCount} reviews`}>
              <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />{product.rating} <span className="font-normal text-slate-500">({product.reviewsCount})</span>
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-base font-bold text-slate-900">₹{product.price}</span>
          {off > 0 && <><s className="text-xs text-slate-500">₹{product.mrp}</s><span className="text-xs font-semibold text-emerald-800">{off}% off</span></>}
        </div>

        <div className="mt-auto pt-2.5">
          {!product.inStock ? (
            <p className="h-10 flex items-center justify-center rounded-lg bg-slate-100 text-sm font-semibold text-slate-600" data-testid="sold-out-label">{product.soldOut ? 'Sold out' : 'Out of stock'}</p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5" id={`btn-grid-${product.id}`}>
              {inCart ? (
                <div className="h-10 flex items-center justify-between rounded-lg border border-[#004643] text-[#004643]" onClick={(e) => e.stopPropagation()}>
                  <button type="button" aria-label={`One less ${product.name}`} onClick={() => updateCartQuantity(lineKey, inCart - 1)} className="flex-1 h-full flex items-center justify-center cursor-pointer"><Minus className="w-3.5 h-3.5" /></button>
                  <span className="text-sm font-bold" aria-live="polite">{inCart}</span>
                  <button type="button" aria-label={`One more ${product.name}`} onClick={() => updateCartQuantity(lineKey, inCart + 1)} className="flex-1 h-full flex items-center justify-center cursor-pointer"><Plus className="w-3.5 h-3.5" /></button>
                </div>
              ) : (
                <button type="button" onClick={stop(() => onAddToCart(product))} id={`addtocart-btn-${product.id}`} className="h-10 rounded-lg border border-[#004643] text-[#004643] text-[13px] font-semibold hover:bg-emerald-50 cursor-pointer">Add</button>
              )}
              <button type="button" onClick={stop(() => onBuyNow(product))} id={`buynow-btn-${product.id}`} className="h-10 rounded-lg bg-[#004643] hover:bg-[#003532] text-white !text-white text-[13px] font-semibold whitespace-nowrap cursor-pointer">Buy now</button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
};
