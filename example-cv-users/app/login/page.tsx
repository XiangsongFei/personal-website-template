import {LoginDestination} from '../_components/login-destination';
import {CreationLink} from '../_components/creation-link';
import { AccountForm } from '../_components/account-form';
import { EnterpriseSession } from '../_components/enterprise-session';
import { LoginIntro, UiText } from '../_components/ui-locale';
export default function LoginPage() {
  return <><LoginDestination/><LoginIntro /><EnterpriseSession/>
    <AccountForm mode="login" />
    <div className="account-links"><CreationLink href="/register"><UiText text="注册账号" /></CreationLink><CreationLink href="/forgot-password"><UiText text="忘记密码？" /></CreationLink></div></>;
}
