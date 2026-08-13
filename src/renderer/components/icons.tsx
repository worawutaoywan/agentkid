import type { CSSProperties, ReactNode } from 'react'

type IconProps = {
  size?: number
  style?: CSSProperties
  className?: string
  title?: string
}

function Svg({
  size = 14,
  style,
  className,
  title,
  children,
  viewBox = '0 0 16 16'
}: IconProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      className={className}
      style={{ display: 'block', flexShrink: 0, ...style }}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  )
}

export function IconPaperclip({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path
        d="M10.2 4.4 5.05 9.55a2.2 2.2 0 0 0 3.11 3.11l5.7-5.7a3.4 3.4 0 0 0-4.81-4.81L3.3 7.9a.75.75 0 0 0 1.06 1.06l5.75-5.75a1.9 1.9 0 1 1 2.69 2.69l-5.7 5.7a.7.7 0 1 1-.99-.99l4.75-4.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconChevronRight({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <path
        d="M4 2.5 8.2 6 4 9.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconChevronDown({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <path
        d="M2.5 4 6 8.2 9.5 4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconCheck({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <path
        d="M2.5 6.2 4.8 8.5 9.5 3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconArrowRight({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <path
        d="M2 6h7.5M6.5 3.2 9.8 6 6.5 8.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconClose({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <path
        d="M3 3l6 6M9 3 3 9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </Svg>
  )
}

export function IconCaret({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 8 14" {...rest}>
      <rect x="2" y="1" width="4" height="12" rx="1" fill="currentColor" />
    </Svg>
  )
}

export function IconSendUp({ size = 15, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path
        d="M8 12.5V3.5M8 3.5L4.5 7M8 3.5L11.5 7"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function IconStop({ size = 12, ...rest }: IconProps) {
  return (
    <Svg size={size} viewBox="0 0 12 12" {...rest}>
      <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
    </Svg>
  )
}

export function IconExpand({ size = 13, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path
        d="M9.5 2.5H13.5V6.5M13.5 2.5L8.5 7.5M6.5 13.5H2.5V9.5M2.5 13.5L7.5 8.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}
