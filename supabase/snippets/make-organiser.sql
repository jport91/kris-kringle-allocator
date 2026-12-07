-- Gives an existing Supabase Auth user organiser access.
-- 1. Create the user first: Supabase → Authentication → Users → Add user →
--    Create new user (tick "Auto Confirm User").
-- 2. Replace the email below and run this in the SQL editor.

insert into public.admins (user_id)
select id from auth.users where email = lower('you@yourcompany.com')
on conflict (user_id) do nothing;

-- Check it worked (should return one row):
select u.email, a.created_at
from public.admins a
join auth.users u on u.id = a.user_id;

-- To remove an organiser later:
-- delete from public.admins where user_id = (select id from auth.users where email = 'old@yourcompany.com');
