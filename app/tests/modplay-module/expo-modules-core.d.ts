// (the stand-in in run.js takes the place of expo-modules-core)
declare module "expo-modules-core" {
  export function requireNativeModule(name: string): any;
}
