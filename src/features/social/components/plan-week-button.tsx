'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { planWeekAction } from '../server/post-actions';

export function PlanWeekButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant='outline'
      className='rounded-full'
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await planWeekAction();
          if (!result.ok) return void toast.error(result.error);
          toast.success(
            `Linda planned ${result.data.planned} posts. Add your photos, then tap Schedule on each.`
          );
        })
      }
    >
      {pending ? (
        <Icons.spinner className='size-4 animate-spin' />
      ) : (
        <Icons.sparkles className='size-4' aria-hidden />
      )}
      {pending ? 'Linda is planning…' : 'Plan my week'}
    </Button>
  );
}
