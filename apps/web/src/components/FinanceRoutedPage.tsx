import React from 'react';
import {useLocation} from '../lib/router.js';
export function FinanceRoutedPage({children}:{children:React.ReactElement}){const location=useLocation();return React.cloneElement(children,{key:location.pathname});}
