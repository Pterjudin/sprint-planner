import { Suspense } from 'react';
import { requireOwner } from '@/server/owner';
import { loadPlan } from '@/server/views';
import { Loading } from '../ui/loading';
import { Shell } from '../ui/shell';
import { Planner } from './planner';

export default async function PlanPage() {
  await requireOwner();
  return (
    <Shell current="Plan">
      <Suspense fallback={<Loading />}>
        <Plan />
      </Suspense>
    </Shell>
  );
}

const Plan = async () => <Planner plan={await loadPlan()} />;
