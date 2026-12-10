import { cn } from '@/lib/utils'

/** Loom 品牌图标：几何「L」与经纬边框交织，中心节点代表受监控的域名。 */
export function LoomIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path
        d="M9.5 9.5V22.5H22.5"
        className="stroke-primary-foreground"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 9.5H22.5V17"
        className="stroke-primary-foreground"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.45"
      />
      <circle cx="16" cy="16" r="2" className="fill-primary-foreground" />
    </svg>
  )
}
