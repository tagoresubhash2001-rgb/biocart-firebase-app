import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { usePageCMS } from '../../hooks/usePageCMS';
import { INITIAL_BLOG_POSTS } from '../../data/initialBlogs';
import { AdminService } from '../../services/AdminService';
import { BlogPost } from '../../types/blog';
import { buildSeoDescription, productQuantityLabel } from '../../utils/productText';
import { SITE_URL as CANONICAL_DOMAIN, absoluteUrl, categoryPath, productPath } from '../../utils/siteUrls';
import { BRAND_FAQS, HOME_DESCRIPTION, HOME_TITLE, ORGANIZATION_SCHEMA, WEBSITE_SCHEMA, faqSchema } from '../../data/brandFacts';

/** Tabs whose page record has another name. */
const PAGE_OF_TAB: Record<string, string> = { about: 'about-us', contact: 'contact-us', shop: 'shop-catalog' };
const NOT_CMS_PAGES = [
  'admin', 'vendor', 'dashboard', 'product-details', 'blogs', 'blog', 'vendor-onboarding', 'vendor-login', 'admin-login', 'customer-login', 'distributor-portal', '404',
];

export const SEOManager: React.FC = () => {
  const { currentTab, subView, activeProductDetails: openProduct, productLoading, selectedCategory, activeBlogSlug } = useApp();
  // The product opened last is remembered; it describes the page only while its own page is showing.
  const onProductPage = currentTab === 'product-details' && !subView;
  const activeProductDetails = onProductPage ? openProduct : null;
  const [currentBlog, setCurrentBlog] = useState<BlogPost | null>(null);
  // The page as it is on the site now, with the title and description typed in the page editor.
  const pageKey = subView || NOT_CMS_PAGES.includes(currentTab) ? '' : PAGE_OF_TAB[currentTab] || currentTab;
  const { cmsData: cmsPage, customised, hidden: pageHidden, loading: pageLoading } = usePageCMS(pageKey);

  // Subscribe/Fetch blog metadata if on a blog post page
  useEffect(() => {
    if (currentTab === 'blogs' && activeBlogSlug) {
      // 1. Check local seed blogs first
      const seedMatch = INITIAL_BLOG_POSTS.find(b => b.slug === activeBlogSlug || b.id === activeBlogSlug);
      if (seedMatch) {
        setCurrentBlog(seedMatch);
      }
      // 2. Fetch/subscribe from Firestore to ensure real-time edits reflect
      AdminService.getBlogByIdOrSlug(activeBlogSlug).then(remote => {
        if (remote) {
          setCurrentBlog(remote as BlogPost);
        }
      }).catch(err => {
        console.warn('SEOManager blog lookup error:', err);
      });
    } else {
      setCurrentBlog(null);
    }
  }, [currentTab, activeBlogSlug]);

  useEffect(() => {
    // Default BioCart Global Brand SEO
    let title = HOME_TITLE;
    let description = HOME_DESCRIPTION;
    let ogImage = `${CANONICAL_DOMAIN}/assets/biocart_logo_official.png`;
    let ogType = 'website';
    let cleanPath = currentTab === 'home' ? '/' : `/${currentTab}`;
    let noIndex = false;

    if (activeProductDetails) {
      // 1. Product Detail Page SEO
      const seoInput = { name: activeProductDetails.name, category: activeProductDetails.category, quantityLabel: productQuantityLabel(activeProductDetails), description: activeProductDetails.shortDescription || activeProductDetails.description };
      const size = String(activeProductDetails.quantityLabel || '').trim();
      title = activeProductDetails.seoTitle || `${activeProductDetails.name}${size && !activeProductDetails.name.toLowerCase().includes(size.toLowerCase()) ? ` – ${size}` : ''} | BioCart`;
      description = activeProductDetails.seoDescription || buildSeoDescription(seoInput);
      ogImage = absoluteUrl(activeProductDetails.image || '/assets/biocart_logo_official.png');
      cleanPath = productPath(activeProductDetails);
      ogType = 'product';
      noIndex = activeProductDetails.noIndex || /^\s*test\b/i.test(activeProductDetails.name);
    } else if (onProductPage) {
      title = 'Product | BioCart';
      noIndex = !productLoading; // there is no such product on sale
    } else if (currentTab === 'blogs' && activeBlogSlug && currentBlog) {
      // 2. Individual Published Blog Post SEO
      title = currentBlog.seo?.title || `${currentBlog.title} | BioCart Agriculture Knowledge`;
      description = currentBlog.seo?.metaDescription || currentBlog.excerpt || `Read ${currentBlog.title} on BioCart. Expert guides on Indian organic farming and soil health.`;
      ogImage = currentBlog.coverImage ? (currentBlog.coverImage.startsWith('http') ? currentBlog.coverImage : `${CANONICAL_DOMAIN}${currentBlog.coverImage}`) : ogImage;
      cleanPath = `/blogs/${currentBlog.slug}`;
      ogType = 'article';
      noIndex = currentBlog.seo?.noIndex || currentBlog.status !== 'published';
    } else if (currentTab === 'blogs') {
      // 3. Blog Listing Archive SEO
      title = 'BioCart Green Journal | Organic Farming & Terrace Gardening Guides India';
      description = 'Explore agronomy guides, soil conditioning tips, vermicompost application charts, and natural pest solutions written by agricultural specialists.';
      cleanPath = '/blogs';
      ogImage = 'https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?auto=format&fit=crop&w=1200&q=80';
    } else if (subView === 'dashboard') {
      title = 'My Green Dashboard | BioCart Members';
      description = 'Manage your BioCart member details, track active organic gardening orders, and view your favorited eco-supplies.';
      cleanPath = '/dashboard';
      noIndex = true; // Private user route
    } else if (subView === 'dealer-portal' || currentTab === 'dealer-portal') {
      title = (customised && cmsPage?.seo?.title) || 'Authorized Dealer Portal | BioCart Solutions';
      description = (customised && cmsPage?.seo?.description) || 'Access wholesale trade resources, bulk ordering catalogs, and compliance verification certificates for BioCart retailers.';
      cleanPath = '/dealer-portal';
    } else if (subView === 'distributor-portal' || currentTab === 'distributor-portal') {
      title = 'Industrial Distributor Console | BioCart';
      description = 'Manage large-scale bulk freight dispatches, agricultural supply chain tracking, and wholesale invoices for BioCart distributors.';
      cleanPath = '/distributor-portal';
    } else if (currentTab === 'shop') {
      const saved = customised && selectedCategory === 'All' ? cmsPage?.seo : undefined;
      title = saved?.title || (selectedCategory !== 'All' ? `Buy ${selectedCategory} Online in India | BioCart` : 'Shop All Products | BioCart');
      description = saved?.description || (selectedCategory !== 'All' ? `${selectedCategory} on BioCart, delivered across India.` : 'All products on BioCart: organic fertilizers, potting mix, plant care, seeds, gardening accessories and instant foods, delivered across India.');
      ogImage = 'https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?q=80&w=1200&auto=format&fit=crop';
      cleanPath = categoryPath(selectedCategory);
    } else if (['vendor-login', 'admin-login', 'customer-login'].includes(currentTab)) {
      title = 'Sign in | BioCart';
      noIndex = true;
    } else if (currentTab === 'vendor-onboarding') {
      title = 'Sell on BioCart | Register Your Store';
      description = 'Farmers, makers and shops can sell organic and healthy-living products across India on BioCart. Apply online, add your products and open your store.';
    } else if (cmsPage) {
      title = cmsPage.seo?.title || `${cmsPage.title} | BioCart Organic Horticulture`;
      description = cmsPage.seo?.description || cmsPage.description || description;
      cleanPath = cmsPage.id === 'home' ? '/' : `/${cmsPage.slug || cmsPage.id}`;
      if (cmsPage.seo?.ogImage) ogImage = cmsPage.seo.ogImage;
      noIndex = pageHidden;
      if (cmsPage.id === 'home') {
        // The title the site was first filled with does not say that this is the official shop.
        if (/Pure Organic & Regenerative Agriculture Inputs$/.test(title)) { title = HOME_TITLE; description = HOME_DESCRIPTION; }
      }
    } else if (pageKey && !pageLoading) {
      title = 'Page not found | BioCart';
      noIndex = true;
    }

    // Apply document title
    document.title = title;

    // Dynamically inject/prepare high-resolution official Favicon and Apple Touch Icon
    const setFavicon = () => {
      let link: HTMLLinkElement | null = document.querySelector("link[rel~='icon']");
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      const officialFavicon = '/assets/biocart_logo_official.png';
      link.href = officialFavicon;

      let appleLink: HTMLLinkElement | null = document.querySelector("link[rel='apple-touch-icon']");
      if (!appleLink) {
        appleLink = document.createElement('link');
        appleLink.rel = 'apple-touch-icon';
        document.head.appendChild(appleLink);
      }
      appleLink.href = officialFavicon;
    };
    setFavicon();

    // Helper to set or create meta tags
    const setMetaTag = (nameAttr: string, valueAttr: string, content: string) => {
      let element = document.querySelector(`meta[${nameAttr}="${valueAttr}"]`);
      if (!element) {
        element = document.createElement('meta');
        element.setAttribute(nameAttr, valueAttr);
        document.head.appendChild(element);
      }
      element.setAttribute('content', content);
    };

    // Standard SEO Tags
    setMetaTag('name', 'description', description);
    
    // Don't index private admin or vendor portal views, or private user routes
    const isPrivate = noIndex || ['admin', 'vendor'].includes(subView || '') || ['admin', 'vendor'].includes(currentTab);
    setMetaTag('name', 'robots', isPrivate ? 'noindex, nofollow' : 'index, follow, max-image-preview:large');

    // Canonical URL strictly anchored to production domain
    let canonicalUrl = `${CANONICAL_DOMAIN}${cleanPath}`;
    if (activeProductDetails?.canonicalUrl) {
      canonicalUrl = activeProductDetails.canonicalUrl;
    } else if (currentBlog?.seo?.canonicalUrl) {
      canonicalUrl = currentBlog.seo.canonicalUrl;
    }

    let canonicalLink: HTMLLinkElement | null = document.querySelector("link[rel='canonical']");
    if (!canonicalLink) {
      canonicalLink = document.createElement('link');
      canonicalLink.rel = 'canonical';
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.href = canonicalUrl;

    // Open Graph Tags
    setMetaTag('property', 'og:title', title);
    setMetaTag('property', 'og:description', description);
    setMetaTag('property', 'og:image', ogImage);
    setMetaTag('property', 'og:url', canonicalUrl);
    setMetaTag('property', 'og:type', ogType);
    setMetaTag('property', 'og:site_name', 'BioCart');

    // Twitter Cards
    setMetaTag('name', 'twitter:card', 'summary_large_image');
    setMetaTag('name', 'twitter:title', title);
    setMetaTag('name', 'twitter:description', description);
    setMetaTag('name', 'twitter:image', ogImage);

    // ==========================================
    // JSON-LD Structured Data Schema Injection
    // ==========================================
    const injectJsonLd = (id: string, schema: object) => {
      let script = document.getElementById(id) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = id;
        script.type = 'application/ld+json';
        document.head.appendChild(script);
      }
      script.text = JSON.stringify(schema);
    };

    const removeJsonLd = (id: string) => {
      const script = document.getElementById(id);
      if (script) {
        script.remove();
      }
    };

    // 1. Organization & WebSite Schemas
    injectJsonLd('schema-organization', ORGANIZATION_SCHEMA);
    injectJsonLd('schema-website', WEBSITE_SCHEMA);

    // 2. BreadcrumbList Schema
    const breadcrumbs: { name: string; item: string }[] = [{ name: 'Home', item: `${CANONICAL_DOMAIN}/` }];

    if (activeProductDetails) {
      breadcrumbs.push({ name: 'Shop', item: `${CANONICAL_DOMAIN}/shop` });
      breadcrumbs.push({
        name: activeProductDetails.category,
        item: `${CANONICAL_DOMAIN}${categoryPath(activeProductDetails.category)}`
      });
      breadcrumbs.push({
        name: activeProductDetails.name,
        item: canonicalUrl
      });
    } else if (currentTab === 'blogs' && activeBlogSlug && currentBlog) {
      breadcrumbs.push({ name: 'Blogs', item: `${CANONICAL_DOMAIN}/blogs` });
      breadcrumbs.push({ name: currentBlog.category, item: `${CANONICAL_DOMAIN}/blogs` });
      breadcrumbs.push({ name: currentBlog.title, item: canonicalUrl });
    } else if (currentTab === 'blogs') {
      breadcrumbs.push({ name: 'Blogs', item: `${CANONICAL_DOMAIN}/blogs` });
    } else if (currentTab === 'shop') {
      breadcrumbs.push({ name: 'Shop', item: `${CANONICAL_DOMAIN}/shop` });
      if (selectedCategory && selectedCategory !== 'All') {
        breadcrumbs.push({
          name: selectedCategory,
          item: `${CANONICAL_DOMAIN}${categoryPath(selectedCategory)}`
        });
      }
    } else if (cmsPage && cmsPage.id !== 'home') {
      breadcrumbs.push({ name: cmsPage.title, item: canonicalUrl });
    }

    if (breadcrumbs.length > 1) {
      injectJsonLd('schema-breadcrumbs', {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbs.map((crumb, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: crumb.name,
          item: crumb.item
        }))
      });
    } else {
      removeJsonLd('schema-breadcrumbs');
    }

    // 3. Product Schema (Only on product details page)
    if (activeProductDetails) {
      const productSchema: Record<string, any> = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: activeProductDetails.name,
        image: activeProductDetails.images && activeProductDetails.images.length > 0
          ? activeProductDetails.images.map(absoluteUrl)
          : [ogImage],
        description: activeProductDetails.description || activeProductDetails.shortDescription,
        sku: activeProductDetails.sku || activeProductDetails.id,
        category: activeProductDetails.category,
        ...((activeProductDetails.vendorId || 'biocart') === 'biocart' ? { brand: { '@type': 'Brand', name: 'BioCart' } } : {}),
        offers: {
          '@type': 'Offer',
          url: canonicalUrl,
          priceCurrency: 'INR',
          price: activeProductDetails.price,
          itemCondition: 'https://schema.org/NewCondition',
          availability: activeProductDetails.inStock !== false && activeProductDetails.stockStatus !== 'Out of Stock'
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
          seller: { '@id': `${CANONICAL_DOMAIN}/#organization` }
        }
      };

      if (activeProductDetails.rating && activeProductDetails.reviewsCount) {
        productSchema.aggregateRating = {
          '@type': 'AggregateRating',
          ratingValue: activeProductDetails.rating,
          reviewCount: activeProductDetails.reviewsCount
        };
      }

      injectJsonLd('schema-product', productSchema);
    } else {
      removeJsonLd('schema-product');
    }

    // 4. BlogPosting / Article Schema (Only on published blog posts)
    if (currentTab === 'blogs' && activeBlogSlug && currentBlog && currentBlog.status === 'published') {
      const blogCover = currentBlog.coverImage.startsWith('http')
        ? currentBlog.coverImage
        : `${CANONICAL_DOMAIN}${currentBlog.coverImage}`;

      const articleSchema: Record<string, any> = {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': canonicalUrl
        },
        headline: currentBlog.title,
        description: currentBlog.excerpt,
        image: [blogCover],
        datePublished: currentBlog.publishedAt || currentBlog.createdAt,
        dateModified: currentBlog.updatedAt || currentBlog.createdAt,
        author: { '@id': `${CANONICAL_DOMAIN}/#organization` },
        publisher: { '@id': `${CANONICAL_DOMAIN}/#organization` }
      };

      injectJsonLd('schema-article', articleSchema);

      // 5. FAQPage Schema if blog post contains an FAQ block
      const faqBlock = currentBlog.blocks.find(b => b.type === 'faq' && Array.isArray(b.data?.items) && b.data.items.length > 0);
      if (faqBlock) {
        injectJsonLd('schema-faq', {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: faqBlock.data.items.map((item: any) => ({
            '@type': 'Question',
            name: item.question,
            acceptedAnswer: {
              '@type': 'Answer',
              text: item.answer
            }
          }))
        });
      } else {
        removeJsonLd('schema-faq');
      }

    } else {
      removeJsonLd('schema-article');
      if (currentTab === 'home' && !subView) injectJsonLd('schema-faq', faqSchema(BRAND_FAQS));
      else removeJsonLd('schema-faq');
    }

  }, [currentTab, subView, activeProductDetails, productLoading, pageKey, pageLoading, selectedCategory, activeBlogSlug, currentBlog, cmsPage, customised, pageHidden]);

  return null;
};
