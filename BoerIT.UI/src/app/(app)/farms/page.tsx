'use client';

import { Suspense, useEffect, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, MapPin, Pencil, Trash2, ArrowRight, Loader2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

import { farmsApi } from '@/lib/api/farms';
import { farmSchema, type FarmFormData } from '@/lib/validators';
import { ApiError } from '@/lib/api/client';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLoader, ErrorMessage } from '@/components/ui/Feedback';
import { NumberInput } from '@/components/ui/NumberInput';
import { formatNumber } from '@/lib/utils';
import { CURRENCIES, type Farm } from '@/types/farm';
import { useErrorText, useT } from '@/components/PreferencesProvider';
import type { MessageKey } from '@/lib/i18n';

const inputClass =
  'w-full bg-stone-900 border border-stone-600 text-white text-base placeholder-stone-500 rounded-lg px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 transition-colors';

function Label({ htmlFor, children, optional }: { htmlFor: string; children: React.ReactNode; optional?: boolean }) {
  const t = useT();
  return (
    <label htmlFor={htmlFor} className="block text-base font-medium text-white mb-1.5">
      {children}
      {optional && <span className="text-stone-400 font-normal"> {t('common.optional')}</span>}
    </label>
  );
}

export default function FarmsPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <FarmsList />
    </Suspense>
  );
}

function FarmsList() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useT();
  const errorText = useErrorText();
  const { data: farms, isLoading, error, mutate } = useSWR<Farm[]>('farms', farmsApi.list);
  const [showForm, setShowForm] = useState(false);
  const [editingFarm, setEditingFarm] = useState<Farm | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FarmFormData>({
    resolver: zodResolver(farmSchema),
  });
  const landHectares = watch('landHectares');

  function openCreate() {
    setEditingFarm(null);
    reset({ name: '', description: '', location: '', landHectares: undefined as unknown as number, currency: 'ZAR' });
    setShowForm(true);
  }

  // "New farm" buttons elsewhere link here with ?new=1 so the form opens straight away
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      openCreate();
      router.replace('/farms');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Open straight into the form when the user has no farms yet
  useEffect(() => {
    if (farms && farms.length === 0) openCreate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farms?.length]);

  function openEdit(farm: Farm) {
    setEditingFarm(farm);
    reset({
      name: farm.name,
      description: farm.description ?? '',
      location: farm.location ?? '',
      landHectares: farm.landHectares,
      currency: farm.currency ?? 'ZAR',
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function onSubmit(data: FarmFormData) {
    try {
      if (editingFarm) {
        await farmsApi.update(editingFarm.id, data);
        toast.success(t('farms.updated', { name: data.name }));
      } else {
        // New farms go straight into the step-by-step farm setup
        const farm = await farmsApi.create(data);
        toast.success(t('farms.created', { name: data.name }));
        await mutate();
        router.push(`/farms/${farm.id}/parameters`);
        return;
      }
      await mutate();
      setShowForm(false);
      reset();
    } catch (err) {
      toast.error(err instanceof ApiError && err.status === 400 ? err.message : t('common.networkError'));
    }
  }

  async function handleDelete(farm: Farm) {
    setDeletingId(farm.id);
    try {
      await farmsApi.delete(farm.id);
      toast.success(t('farms.deleted', { name: farm.name }));
      await mutate();
    } catch {
      toast.error(t('farms.deleteFailed'));
    } finally {
      setDeletingId(null);
      setConfirmingDeleteId(null);
    }
  }

  if (isLoading) return <PageLoader />;
  if (error) return <ErrorMessage message={t('farms.loadError')} />;

  const isFirstFarm = !editingFarm && farms?.length === 0;

  return (
    <div>
      <PageHeader
        title={t('farms.title')}
        description={t('farms.description')}
        action={!showForm && (
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base transition-colors"
          >
            <Plus className="w-5 h-5" />
            {t('common.addFarm')}
          </button>
        )}
      />

      {/* Create / Edit Form */}
      {showForm && (
        <div className="bg-stone-900 border border-stone-700 rounded-xl p-5 sm:p-6 mb-8">
          <h2 className="text-white text-xl font-semibold">
            {editingFarm ? t('farms.editTitle', { name: editingFarm.name }) : isFirstFarm ? t('farms.addFirstTitle') : t('farms.addTitle')}
          </h2>
          {!editingFarm && (
            <p className="text-stone-300 text-base mt-1 mb-5">
              {t('farms.formIntro')}
            </p>
          )}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5 mt-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <Label htmlFor="name">{t('farms.name')}</Label>
                <input id="name" {...register('name')} className={inputClass} placeholder={t('farms.namePlaceholder')} />
                {errors.name && <p className="mt-1.5 text-sm text-red-400">{errorText(errors.name.message)}</p>}
              </div>
              <div>
                <Label htmlFor="location" optional>{t('farms.town')}</Label>
                <input id="location" {...register('location')} className={inputClass} placeholder={t('farms.townPlaceholder')} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <Label htmlFor="landHectares">{t('farms.size')}</Label>
                <div className="flex items-center gap-2">
                  <NumberInput
                    id="landHectares"
                    value={landHectares == null || Number.isNaN(landHectares) ? '' : String(landHectares)}
                    onChange={(v) => setValue('landHectares', v === '' ? (undefined as unknown as number) : Number(v), { shouldValidate: !!errors.landHectares })}
                    placeholder={t('farms.sizePlaceholder')}
                    className="w-full text-left"
                  />
                  <span className="text-base text-stone-300">{t('common.hectares')}</span>
                </div>
                {errors.landHectares && <p className="mt-1.5 text-sm text-red-400">{t('v.landHectares')}</p>}
              </div>
              <div>
                <Label htmlFor="currency">{t('farms.currency')}</Label>
                <select id="currency" {...register('currency')} className={inputClass}>
                  {CURRENCIES.map((c) => (
                    <option key={c.value} value={c.value}>{t(`currency.${c.value}` as MessageKey)}</option>
                  ))}
                </select>
                {errors.currency && <p className="mt-1.5 text-sm text-red-400">{errorText(errors.currency.message)}</p>}
              </div>
            </div>
            <div>
              <Label htmlFor="description" optional>{t('farms.notes')}</Label>
              <input id="description" {...register('description')} className={inputClass} placeholder={t('farms.notesPlaceholder')} />
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
              {!isFirstFarm && (
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-5 py-3 rounded-lg text-base text-stone-300 hover:text-white hover:bg-stone-800 transition-colors"
                >
                  {t('common.cancel')}
                </button>
              )}
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-ink font-semibold px-6 py-3 rounded-lg text-base transition-colors"
              >
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {editingFarm ? t('farms.save') : <>{t('farms.nextAnimals')} <ArrowRight className="w-4 h-4" /></>}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Farms list */}
      {farms && farms.length > 0 && (
        <div className="space-y-3">
          {farms.map((farm) => (
            <div key={farm.id} className="bg-stone-900 border border-stone-800 rounded-xl p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <Link href={`/farms/${farm.id}`} className="flex items-center gap-4 min-w-0 group">
                  <div className="w-11 h-11 bg-amber-500/10 border border-amber-500/20 rounded-lg flex items-center justify-center flex-shrink-0">
                    <MapPin className="w-5 h-5 text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-white text-lg font-semibold truncate group-hover:text-amber-400 transition-colors">{farm.name}</h3>
                    <p className="text-stone-400 text-sm mt-0.5">
                      {farm.location && `${farm.location} · `}
                      {formatNumber(farm.landHectares)} {t('common.hectares')} · {farm.currency === 'NAD' ? t('farms.pricesInNAD') : t('farms.pricesInZAR')}
                    </p>
                  </div>
                </Link>

                {confirmingDeleteId === farm.id ? (
                  <div className="flex flex-wrap items-center gap-2 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                    <span className="text-sm text-red-200">{t('farms.confirmDelete', { name: farm.name })}</span>
                    <button
                      onClick={() => handleDelete(farm)}
                      disabled={deletingId === farm.id}
                      className="inline-flex items-center gap-1.5 bg-red-500 hover:bg-red-600 text-paper text-sm font-semibold px-3 py-2 rounded-lg"
                    >
                      {deletingId === farm.id && <Loader2 className="w-4 h-4 animate-spin" />}
                      {t('common.yesDelete')}
                    </button>
                    <button
                      onClick={() => setConfirmingDeleteId(null)}
                      className="text-sm text-stone-200 hover:text-white px-3 py-2 rounded-lg hover:bg-stone-800"
                    >
                      {t('common.keepIt')}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={() => openEdit(farm)}
                      className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm text-stone-300 hover:text-white hover:bg-stone-800 rounded-lg transition-colors"
                    >
                      <Pencil className="w-4 h-4" /> {t('common.edit')}
                    </button>
                    <button
                      onClick={() => setConfirmingDeleteId(farm.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm text-stone-300 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" /> {t('common.delete')}
                    </button>
                    <Link
                      href={`/farms/${farm.id}`}
                      className="inline-flex items-center gap-1.5 bg-stone-700 hover:bg-stone-600 text-white px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
                    >
                      {t('common.openFarm')} <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
