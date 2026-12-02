import { useErpTheme } from '@/lib/erpTheme';

export default function GfarmMark({ className = '', alt = '' }) {
  const { theme } = useErpTheme();
  return <img src={`/icons/gfarm-${theme}.svg?v=5`} alt={alt} className={`gfarm-brand-icon ${className}`} />;
}
