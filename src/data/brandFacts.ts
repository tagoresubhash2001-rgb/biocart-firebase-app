/**
 * Who BioCart is, in plain sentences. Shown on the home page, and used for the page that search engines and
 * AI assistants read (scripts/prerender.ts). State only facts that are true today.
 */
import { BUSINESS_CONFIG } from '../config/businessConfig';

const c = BUSINESS_CONFIG.contact;

export const BRAND_SUMMARY =
  'BioCart (biocart.in) is an Indian online marketplace for organic gardening and healthy living: fertilizers, potting mix, plant care, seeds, gardening accessories and instant foods, from BioCart and independent sellers.';

export const HOME_TITLE = 'BioCart – Official Store | Organic Gardening Products Online India';
export const HOME_DESCRIPTION =
  'Official BioCart website. Buy organic fertilizers, vermicompost, potting mix, seeds, plant care and instant foods online, delivered across India from Tirupati.';

export const BRAND_FAQS: { question: string; answer: string }[] = [
  { question: 'What is BioCart?', answer: BRAND_SUMMARY },
  {
    question: 'What is the official BioCart website?',
    answer: 'The official BioCart website is https://biocart.in. BioCart is not connected with BioCarta or with other companies that have a similar name.',
  },
  {
    question: 'Who runs BioCart, and where is it based?',
    answer: 'BioCart is run by Sindulis Innovative Solutions, a registered micro enterprise (Udyam UDYAM-AP-23-0104910) in Tirupati, Andhra Pradesh, India. Its founders are Prashanthi Pallapothula and Tagore Subhash Maguluri.',
  },
  { question: 'Does BioCart deliver across India?', answer: 'Yes. Orders are delivered by courier to addresses across India. Any delivery charge is shown at checkout before you pay.' },
  { question: 'Can I return a product to BioCart?', answer: 'If a parcel arrives damaged, ask for a return within 7 days of delivery and add a photo of the damage.' },
  { question: 'How can I sell on BioCart?', answer: 'Farmers, makers and shops can apply at https://biocart.in/vendor-onboarding, add their products and sell once the store is approved.' },
  { question: 'How do I contact BioCart?', answer: `Call or WhatsApp ${c.supportPhoneDisplay} or write to ${c.supportEmail} (${c.businessHours}).` },
];

/** Structured data about the business, for every page. One record, one id, so search engines see one BioCart. */
export const ORGANIZATION_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'OnlineStore',
  '@id': 'https://biocart.in/#organization',
  name: 'BioCart',
  alternateName: ['Bio Cart', 'biocart.in', 'BioCart India'],
  legalName: 'Sindulis Innovative Solutions',
  url: 'https://biocart.in/',
  logo: 'https://biocart.in/assets/biocart_logo_official.png',
  image: 'https://biocart.in/assets/biocart_logo_official.png',
  description: BRAND_SUMMARY,
  disambiguatingDescription: 'Indian organic gardening and healthy living marketplace based in Tirupati. Not related to BioCarta.',
  email: c.supportEmail,
  telephone: c.supportPhone,
  address: { '@type': 'PostalAddress', addressLocality: 'Tirupati', addressRegion: 'Andhra Pradesh', postalCode: '517507', addressCountry: 'IN' },
  areaServed: { '@type': 'Country', name: 'India' },
  founder: [
    { '@type': 'Person', name: 'Prashanthi Pallapothula' },
    { '@type': 'Person', name: 'Tagore Subhash Maguluri' },
  ],
  contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', telephone: c.supportPhone, email: c.supportEmail, areaServed: 'IN', availableLanguage: ['en', 'hi', 'te'] },
  sameAs: ['https://www.instagram.com/bio_cart/'],
};

export const WEBSITE_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': 'https://biocart.in/#website',
  url: 'https://biocart.in/',
  name: 'BioCart',
  alternateName: ['Bio Cart', 'biocart.in'],
  inLanguage: 'en-IN',
  publisher: { '@id': 'https://biocart.in/#organization' },
};

export const faqSchema = (items: { question: string; answer: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: items.map((i) => ({ '@type': 'Question', name: i.question, acceptedAnswer: { '@type': 'Answer', text: i.answer } })),
});
