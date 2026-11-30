import { useState } from 'react';

interface Props {
  src?: string;
  alt: string;
  size?: number;
  round?: boolean;
  className?: string;
  eager?: boolean;
  children?: React.ReactNode;
}

/** Album/artist art with a record-groove placeholder when missing or broken. */
export function Artwork({ src, alt, size, round, className = '', eager, children }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const style = size ? { width: size, height: size } : undefined;
  const show = src && failed !== src;
  return (
    <div className={`art ${round ? 'round' : ''} ${className}`} style={style}>
      {show ? (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      ) : (
        <div className="art-placeholder" role="img" aria-label={alt} />
      )}
      {children}
    </div>
  );
}
