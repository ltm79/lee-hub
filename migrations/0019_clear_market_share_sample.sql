delete from market_share
where source = 'leepro'
   or id in (
     'sgv-2024-0-jll',
     'sgv-2024-0-lee',
     'sgv-2024-0-colliers',
     'sgv-2024-0-cbre',
     'sgv-2024-0-cushman',
     'sgv-2024-0-daum',
     'sgv-2024-0-newmark-frank',
     'sgv-2024-0-kidder',
     'sgv-2025-0-lee',
     'sgv-2025-0-cushman',
     'sgv-2025-0-colliers',
     'sgv-2025-0-cbre',
     'sgv-2025-0-jll',
     'sgv-2025-0-daum',
     'sgv-2025-0-newmark-frank',
     'sgv-2025-0-kidder',
     'sgv-2026-0-cbre',
     'sgv-2026-0-cushman',
     'sgv-2026-0-lee',
     'sgv-2026-0-daum',
     'sgv-2026-0-jll',
     'sgv-2026-0-colliers',
     'sgv-2026-0-newmark-frank',
     'sgv-2026-0-newmark',
     'sgv-2026-0-kidder'
   );
