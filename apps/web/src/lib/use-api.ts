'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from './api';

export function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    apiRequest<T>(path)
      .then((result) => { if (current) setData(result); })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : 'เกิดข้อผิดพลาด'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [path, revision]);

  return { data, error, loading, reload: () => setRevision((value) => value + 1) };
}