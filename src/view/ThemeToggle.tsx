import { Toggle, ToggleIcon } from '@ui-sdk/react/toggle'
import { cn } from './cn.ts'
import { useUi } from './ui-store.ts'

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useUi((s) => s.theme)
  const chooseTheme = useUi((s) => s.chooseTheme)
  return (
    <Toggle
      aria-label="Dark mode"
      pressed={theme === 'dark'}
      onPressedChange={(pressed) => chooseTheme(pressed ? 'dark' : 'light')}
      className={cn(
        'size-9 rounded-[9px] border-hair bg-raise text-fg data-pressed:border-hair data-pressed:bg-raise',
        className,
      )}
    >
      <ToggleIcon>
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-[18px] fill-none stroke-current stroke-2"
        >
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" className="fill-current" />
        </svg>
      </ToggleIcon>
    </Toggle>
  )
}
