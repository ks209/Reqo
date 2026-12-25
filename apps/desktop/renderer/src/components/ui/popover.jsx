import { Popover as PopoverPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({ className, ...props }) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align="end"
        sideOffset={4}
        className={cn('z-50 w-72 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg', className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
