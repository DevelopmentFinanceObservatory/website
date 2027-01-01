import { redirect } from 'next/navigation';

// The first sign-in makes an account. Old links to /register keep working and keep their `next`.
const RegisterPage = async ({
    searchParams,
}: {
    searchParams: Promise<{ next?: string }>;
}) => {
    const { next } = await searchParams;

    redirect(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
};

export default RegisterPage;
