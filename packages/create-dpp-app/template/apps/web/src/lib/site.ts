// What the application calls itself, and which pages are the public reader's.

/** The app's name, beside the logo and in every browser tab. One of the brand-owned pieces: a brand changes it here. */
export const SITE_NAME = 'DPP on BSV Blockchain'

/** The entry of the main menu a page belongs to. A brand's pages are its passports or its products; a passport's own pages are among the passports. */
export function sectionOf(pathname: string): string | undefined {
  const [first, brandId, page] = pathname.split('/').filter((part) => part !== '')
  if (first !== 'brands') return first
  return brandId == null ? 'brands' : page === 'products' ? 'products' : 'passports'
}

/**
 * The pages a member of the public lands on: a passport's own page, where a
 * QR code leads, and the page a transfer offer is accepted on. They carry the
 * public reader's navigation whoever is looking, so a brand member sees the
 * page as the public does.
 */
export const isPublicPage = (pathname: string): boolean => pathname === '/passport' || pathname.startsWith('/passport/') || pathname.startsWith('/accept/')
