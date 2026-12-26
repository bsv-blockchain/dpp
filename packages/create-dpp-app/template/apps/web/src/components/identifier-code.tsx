import { useEffect, useState } from 'react'

/** The code carries the resolver address. The web page and API URLs can change. */
export async function identifierImage(identifier: string) {
  const qr = await import('qrcode')
  return qr.toDataURL(identifier, { width: 384, margin: 4 })
}

/** The identifier's QR code, folded until it is wanted. It sits in a passport's document or in one like it, which draws the fold. */
export function IdentifierCode({ identifier }: { identifier: string }) {
  const [image, setImage] = useState<{ identifier: string; url: string }>()
  useEffect(() => {
    let active = true
    identifierImage(identifier)
      .then(url => { if (active) setImage({ identifier, url }) })
      .catch(() => { if (active) setImage(undefined) })
    return () => { active = false }
  }, [identifier])
  if (image?.identifier !== identifier) return null
  return (
    <details className="text-sm text-muted-foreground">
      <summary>Show QR code</summary>
      <img src={image.url} width={224} height={224} alt={'QR code for ' + identifier} className="mt-2 max-w-full rounded-card border" />
    </details>
  )
}
