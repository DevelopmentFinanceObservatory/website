import type { Metadata } from 'next';

import AuthPage, { AuthPageProps } from '@/components/organisms/LoginScreen/AuthPage';

export const metadata: Metadata = {
    title: 'Sign in — DFO Studio',
    robots: { index: false, follow: false },
};

const LoginPage = (props: AuthPageProps) => <AuthPage {...props} />;

export default LoginPage;
