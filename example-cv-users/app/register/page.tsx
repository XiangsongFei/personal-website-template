import {CreationLink} from '../_components/creation-link';
import { AccountForm } from '../_components/account-form';
import { RegistrationIntro, UiText } from '../_components/ui-locale';
export default function RegisterPage() {
  return <><RegistrationIntro />
    <AccountForm mode="signup" />
    <p className="footnote"><UiText text="已有账号？" /> <CreationLink href="/login"><UiText text="登录" /></CreationLink></p></>;
}
