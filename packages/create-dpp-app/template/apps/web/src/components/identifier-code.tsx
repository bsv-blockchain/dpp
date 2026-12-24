import { useEffect, useState } from 'react'

/** The code carries the resolver address. The web page and API URLs can change. */
export async function identifierImage(identifier: string) {
  const qr = await import('qrcode')
  return qr.toDataURL(identifier, { width: 384, margin: 4 })
}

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
  return <details>
    <summary className="cursor-pointer underline">Show QR code</summary>
    <img src={image.url} width={256} height={256} alt={'QR code for ' + identifier} />
  </details>
}
