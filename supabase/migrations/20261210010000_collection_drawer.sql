-- Çek/senet borçlusu (keşideci; tahsilatı veren firmadan farklı olabilir). Boşsa makbuzda firmanın kısa adı.
alter table public.collections add column if not exists drawer text;
